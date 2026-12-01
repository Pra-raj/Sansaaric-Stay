import { getAccessToken, refreshAccessToken, clearSession } from "./auth";
import { API_BASE_URL } from "./api-base";
import { matchesLocation } from "./hotel-filter";
import { LIMITS, cleanText, isSafeId, sanitizeFileName } from "./admin-security";
import { propertyTypeLabel } from "@/types";
import type {
  ActivityEntry,
  AdminBooking,
  AdminHotel,
  AdminHotelInput,
  AdminReelRow,
  Booking,
  Destination,
  Hotel,
  HotelMediaApi,
  HotelPhoto,
  HotelVideo,
  InboxChannel,
  InboxListItem,
  InboxThread,
  Review,
  Reel,
  ReelComment,
  RevenueSummary,
  TrainingChunk,
  TrainingDocument,
  TrainingDocumentDetail,
  TrainingDocumentStatus,
} from "@/types";

export class ApiError extends Error {
  status: number;
  body: unknown;
  constructor(message: string, status: number, body: unknown) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.body = body;
  }
}

async function doApiFetch(path: string, options: RequestInit = {}): Promise<Response> {
  const token = getAccessToken();
  return fetch(`${API_BASE_URL}${path}`, {
    ...options,
    headers: {
      "Content-Type": "application/json",
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...options.headers,
    },
  });
}

async function apiFetch<T>(path: string, options: RequestInit = {}): Promise<T> {
  const hadToken = Boolean(getAccessToken());
  let res = await doApiFetch(path, options);
  if (res.status === 401 && hadToken) {
    // Access token expired mid-session: refresh once and retry. A failed
    // refresh means the session is gone for good.
    const refreshed = await refreshAccessToken();
    if (refreshed) {
      res = await doApiFetch(path, options);
    } else {
      clearSession();
    }
  }

  if (!res.ok) {
    let body: unknown = null;
    try {
      body = await res.json();
    } catch {
      // no JSON body — leave body as null
    }
    throw new ApiError(
      apiErrorMessage(body) ?? `Request to ${path} failed (${res.status})`,
      res.status,
      body,
    );
  }

  if (res.status === 204) return undefined as T;
  return res.json();
}

/**
 * Pulls a human-readable message out of a DRF-style error body: {detail},
 * {error}, {message}, or a field map of messages. Returns null when none.
 */
function apiErrorMessage(body: unknown): string | null {
  if (typeof body === "string" && body.trim()) return body;
  if (Array.isArray(body) && body.some((m) => typeof m === "string")) {
    return (body as string[]).join("; ");
  }
  if (!body || typeof body !== "object") return null;
  const record = body as Record<string, unknown>;
  for (const key of ["detail", "error", "message"]) {
    const value = record[key];
    if (typeof value === "string" && value.trim()) return value;
  }
  const field = Object.entries(record).find(
    ([, value]) => typeof value === "string" || (Array.isArray(value) && value.some((m) => typeof m === "string")),
  );
  if (!field) return null;
  const value = field[1];
  return Array.isArray(value) ? (value as string[]).join("; ") : (value as string);
}

// List endpoints are paginated: {count, next, previous, results}.
// Unwrap so callers get the bare array they expect.
async function apiList<T>(path: string): Promise<T[]> {
  const data = await apiFetch<T[] | { results: T[] }>(path);
  return Array.isArray(data) ? data : data.results ?? [];
}

/**
 * Walks every page (100 per page) until the API says there is no next page.
 * The page cap is a safety net against a broken `next` value.
 */
async function apiListAll<T>(path: string, maxPages = 10): Promise<T[]> {
  const all: T[] = [];
  const separator = path.includes("?") ? "&" : "?";
  for (let page = 1; page <= maxPages; page++) {
    const data = await apiFetch<
      T[] | { results?: T[]; next?: string | null }
    >(`${path}${separator}page_size=100&page=${page}`);
    if (Array.isArray(data)) {
      all.push(...data);
      break;
    }
    const rows = data.results ?? [];
    all.push(...rows);
    if (!data.next || rows.length === 0) break;
  }
  return all;
}

// ---------------------------------------------------------------------------
// Backend → UI normalizers (same pattern as normalizeInbox/normalizeDocument)
// ---------------------------------------------------------------------------

/** Backend HotelSummarySerializer payload (hotels, recommendations). */
interface RawHotel {
  id: number | string;
  name: string;
  property_type?: string;
  location?: { name?: string; region?: string } | null;
  description?: string;
  amenities?: string[] | null;
  avg_rating?: number | string;
  min_price?: number | string | null;
  // TODO(backend): return a cover image in the hotel list payload (cover_url)
  // so cards don't need a per-hotel media request. Read it when present.
  cover_url?: string | null;
  cover?: string | null;
  image_url?: string | null;
  photo_url?: string | null;
  photos?: (string | { url?: string })[] | null;
}

function normalizeHotel(raw: RawHotel): Hotel {
  const loc = raw.location;
  const firstPhoto = Array.isArray(raw.photos) ? raw.photos[0] : undefined;
  const cover =
    raw.cover_url ??
    raw.cover ??
    raw.image_url ??
    raw.photo_url ??
    (typeof firstPhoto === "string" ? firstPhoto : firstPhoto?.url);
  return {
    id: String(raw.id),
    name: raw.name ?? "",
    location: [loc?.name, loc?.region].filter(Boolean).join(", "),
    propertyType: propertyTypeLabel(raw.property_type),
    rating: Number(raw.avg_rating ?? 0),
    startingPrice: Number(raw.min_price ?? 0),
    tags: [],
    amenities: Array.isArray(raw.amenities)
      ? raw.amenities.filter((item): item is string => typeof item === "string" && item.trim() !== "")
      : [],
    description: raw.description ?? "",
    ...(typeof cover === "string" && cover.trim() ? { imageUrl: cover } : {}),
  };
}

/** Backend public review: identity is deliberately never exposed. */
interface RawHotelReview {
  id: number | string;
  rating: number | string;
  comment?: string;
  created_at?: string;
}

function normalizeReview(raw: RawHotelReview): Review {
  return {
    id: String(raw.id),
    authorName: "Guest",
    rating: Number(raw.rating),
    comment: raw.comment ?? "",
    createdAt: raw.created_at,
  };
}

/** Backend PublicReviewSerializer payload (my reviews). */
interface RawMyReview {
  id: string;
  booking_id: number | string;
  hotel_id: number | string;
  rating: number | string;
  comment?: string;
  created_at?: string;
}

export interface MyReview {
  id: string;
  bookingId: string;
  hotelId: string;
  rating: number;
  comment: string;
  createdAt: string;
}

function normalizeMyReview(raw: RawMyReview): MyReview {
  return {
    id: String(raw.id),
    bookingId: String(raw.booking_id),
    hotelId: String(raw.hotel_id),
    rating: Number(raw.rating),
    comment: raw.comment ?? "",
    createdAt: raw.created_at ?? "",
  };
}

/** Backend BookingSummarySerializer payload. */
interface RawBooking {
  id: string;
  user_id?: number | string;
  hotel_name?: string;
  hotel_location?: string;
  check_in: string;
  check_out: string;
  guests: number;
  status: "pending" | "confirmed" | "cancelled" | "completed";
  has_review?: boolean;
}

function normalizeBooking(raw: RawBooking): Booking {
  const rawStatus = raw.status;
  const status: Booking["status"] =
    rawStatus === "completed"
      ? "Completed"
      : rawStatus === "cancelled"
        ? "Cancelled"
        : "Upcoming";
  return {
    id: String(raw.id),
    hotelName: raw.hotel_name ?? "Hotel",
    location: raw.hotel_location ?? "",
    checkIn: raw.check_in,
    checkOut: raw.check_out,
    guests: raw.guests,
    status,
    rawStatus,
    hasReview: typeof raw.has_review === "boolean" ? raw.has_review : undefined,
    userId: raw.user_id !== undefined ? String(raw.user_id) : undefined,
  };
}

export interface HotelSearchParams {
  location?: string;
  minPrice?: number;
  maxPrice?: number;
  propertyType?: string;
  minRating?: number;
  /** `recommended` uses the backend ranking path before pagination. */
  sort?: string;
}

// All published hotels, fetched once and shared (home counts + search use the
// same list, so the numbers always match). Pages through the API 100 at a time.
let hotelsCache: { at: number; promise: Promise<RawHotel[]> } | null = null;
const HOTELS_TTL_MS = 60_000;

export function clearHotelsCache(): void {
  hotelsCache = null;
}

function fetchAllHotelRows(): Promise<RawHotel[]> {
  const now = Date.now();
  if (hotelsCache && now - hotelsCache.at < HOTELS_TTL_MS) return hotelsCache.promise;
  const promise = (async () => {
    const all: RawHotel[] = [];
    for (let page = 1; page <= 20; page++) {
      const data = await apiFetch<RawHotel[] | { results?: RawHotel[]; next?: string | null }>(
        `/hotels?page_size=100&page=${page}`,
      );
      if (Array.isArray(data)) return data;
      all.push(...(data.results ?? []));
      if (!data.next) break;
    }
    return all;
  })();
  hotelsCache = { at: now, promise };
  promise.catch(() => {
    if (hotelsCache?.promise === promise) hotelsCache = null;
  });
  return promise;
}

export async function getHotels(params: HotelSearchParams = {}): Promise<Hotel[]> {
  const search = new URLSearchParams();
  if (params.location) search.set("location", params.location);
  if (params.minPrice !== undefined) search.set("minPrice", String(params.minPrice));
  if (params.maxPrice !== undefined) search.set("maxPrice", String(params.maxPrice));
  if (params.propertyType) search.set("propertyType", params.propertyType);
  if (params.minRating !== undefined) search.set("minRating", String(params.minRating));
  if (params.sort) search.set("sort", params.sort);
  const qs = search.toString();
  const rows = qs
    ? await apiList<RawHotel>(`/hotels?${qs}&page_size=100`)
    : await fetchAllHotelRows();
  return rows.map(normalizeHotel);
}

// The admin location picker needs every location, not just page 1. Cache the
// result briefly so typing in the form doesn't re-fetch the whole list.
let locationsCache: { at: number; promise: Promise<string[]> } | null = null;
const LOCATIONS_TTL_MS = 60_000;

export function clearLocationsCache(): void {
  locationsCache = null;
}

interface LocationRow {
  id?: string | number;
  name?: string;
  region?: string;
}

/** Existing location names for the admin hotel form (GET /api/locations). */
export async function getLocations(): Promise<string[]> {
  const now = Date.now();
  if (locationsCache && now - locationsCache.at < LOCATIONS_TTL_MS) {
    return locationsCache.promise;
  }
  const promise = apiListAll<LocationRow>("/locations").then((rows) =>
    rows
      .map((row) => (typeof row.name === "string" ? row.name.trim() : ""))
      .filter((name): name is string => name !== ""),
  );
  locationsCache = { at: now, promise };
  promise.catch(() => {
    if (locationsCache?.promise === promise) locationsCache = null;
  });
  return promise;
}

/** Staff-only: create a location, then refresh the cached lists. */
export async function createLocation(input: {
  name: string;
  region?: string;
}): Promise<LocationRow> {
  const name = cleanText(input.name);
  if (name.length < 2 || name.length > 120) {
    throw new Error("Enter a location between 2 and 120 characters.");
  }
  const body: { name: string; region?: string } = { name };
  const region = input.region ? cleanText(input.region) : "";
  if (region) body.region = region;
  const created = await adminRequest(() =>
    apiFetch<LocationRow>("/locations", {
      method: "POST",
      body: JSON.stringify(body),
    }),
  );
  clearLocationsCache();
  clearHotelsCache();
  return created;
}

/** Reuse an existing spelling (case-insensitively) or create the location. */
export async function ensureLocation(name: string, region?: string): Promise<string> {
  const cleaned = cleanText(name);
  if (cleaned.length < 2 || cleaned.length > 120) {
    throw new Error("Enter a location between 2 and 120 characters.");
  }
  const existing = (await getLocations()).find(
    (value) => value.toLowerCase() === cleaned.toLowerCase(),
  );
  if (existing) return existing;
  const created = await createLocation({ name: cleaned, region });
  return typeof created.name === "string" && created.name.trim()
    ? created.name.trim()
    : cleaned;
}

export async function getHotelById(id: string): Promise<Hotel | null> {
  try {
    return await apiFetch<RawHotel>(`/hotels/${id}`).then(normalizeHotel);
  } catch (err) {
    if (err instanceof ApiError && err.status === 404) return null;
    throw err;
  }
}

export async function getHotelReviews(hotelId: string): Promise<Review[]> {
  // Public reviews are paginated (100 per page max). Walk every page until the
  // API says there is no next page, with a safety cap so a broken `next` can
  // never loop forever.
  const rows: RawHotelReview[] = [];
  for (let page = 1; page <= 10; page++) {
    const data = await apiFetch<
      RawHotelReview[] | { results?: RawHotelReview[]; next?: string | null }
    >(`/hotels/${hotelId}/reviews?page_size=100&page=${page}`);
    if (Array.isArray(data)) {
      rows.push(...data);
      break;
    }
    const pageRows = data.results ?? [];
    rows.push(...pageRows);
    if (!data.next || pageRows.length === 0) break;
  }

  // Newest first; reviews without a timestamp keep their order at the end.
  return rows
    .map(normalizeReview)
    .map((review, index) => ({ review, index }))
    .sort((a, b) => {
      const aTime = a.review.createdAt ? Date.parse(a.review.createdAt) : NaN;
      const bTime = b.review.createdAt ? Date.parse(b.review.createdAt) : NaN;
      const aValid = Number.isFinite(aTime);
      const bValid = Number.isFinite(bTime);
      if (aValid && bValid && aTime !== bTime) return bTime - aTime;
      if (aValid !== bValid) return aValid ? -1 : 1;
      return a.index - b.index;
    })
    .map(({ review }) => review);
}

/** Personalized (or popularity-ranked) picks from the recommendation engine. */
export async function getRecommendations(limit = 8): Promise<Hotel[]> {
  const rows = await apiList<RawHotel>(`/recommendations?limit=${limit}`);
  return rows.map(normalizeHotel);
}

export async function getMyBookings(): Promise<Booking[]> {
  const rows = await apiListAll<RawBooking>("/bookings");
  return rows.map(normalizeBooking);
}

/** Cancels a pending booking (backend: DELETE /api/bookings/{id}). */
export async function cancelBooking(id: string): Promise<void> {
  if (!isSafeId(id)) throw new Error("Invalid booking id");
  await apiFetch<void>(`/bookings/${encodeURIComponent(id)}`, { method: "DELETE" });
}

/** Reviews written by the logged-in customer (every page). */
export async function getMyReviews(): Promise<MyReview[]> {
  const rows = await apiListAll<RawMyReview>("/reviews");
  return rows.map(normalizeMyReview);
}

/** Deletes the logged-in guest's own review (backend: DELETE /api/reviews/{id}, 204). */
export async function deleteMyReview(id: string): Promise<void> {
  if (!isSafeId(id)) throw new Error("Invalid review id");
  await apiFetch<void>(`/reviews/${encodeURIComponent(id)}`, { method: "DELETE" });
  clearHotelsCache(); // the hotel's average rating just changed
}

/** Leave a review for a finished stay (backend: POST /api/reviews). */
export async function createReview(payload: {
  bookingId: string;
  rating: number;
  comment: string;
}): Promise<MyReview> {
  const raw = await apiFetch<RawMyReview>("/reviews", {
    method: "POST",
    body: JSON.stringify({
      booking_id: Number.isNaN(Number(payload.bookingId)) ? payload.bookingId : Number(payload.bookingId),
      rating: payload.rating,
      comment: payload.comment,
    }),
  });
  clearHotelsCache(); // the hotel's average rating just changed
  return normalizeMyReview(raw);
}

/** Top places with the real number of hotels (same list and same match rule as the search page). */
export async function getDestinations(limit = 4): Promise<Destination[]> {
  const hotels = await getHotels();
  const names = new Map<string, number>();
  for (const h of hotels) {
    const name = h.location.split(",")[0].trim();
    if (name) names.set(name, 0);
  }
  return [...names.keys()]
    .map((name) => ({
      id: name.toLowerCase(),
      name,
      hotelCount: hotels.filter((h) => matchesLocation(h, name)).length,
    }))
    .sort((a, b) => b.hotelCount - a.hotelCount || a.name.localeCompare(b.name))
    .slice(0, limit);
}

/** Suggestions only — hotel room names remain free text. */
export const ROOM_NAME_SUGGESTIONS = [
  "Standard",
  "Deluxe",
  "Super Deluxe",
  "Suite",
  "Family",
  "Dormitory",
] as const;

export interface Room {
  id: string;
  hotelId: string;
  name: string;
  basePrice: number;
  /** Alias for basePrice; kept for booking-flow compatibility. */
  price: number;
  maxGuests: number;
  totalUnits: number;
}

interface RawRoom {
  id: string | number;
  hotel_id?: string | number;
  name: string;
  base_price: number | string;
  max_guests: number | string;
  total_units?: number | string;
}

function normalizeRoom(raw: RawRoom, fallbackHotelId = ""): Room {
  const basePrice = Number(raw.base_price ?? 0);
  return {
    id: String(raw.id),
    hotelId: String(raw.hotel_id ?? fallbackHotelId),
    name: raw.name ?? "",
    basePrice,
    price: basePrice,
    maxGuests: Number(raw.max_guests ?? 1),
    totalUnits: Number(raw.total_units ?? 1),
  };
}

/** Rooms a guest can book at a hotel (backend: GET /api/hotels/{id}/rooms). */
export async function getHotelRooms(hotelId: string): Promise<Room[]> {
  try {
    const rows = await apiListAll<RawRoom>(`/hotels/${hotelId}/rooms`);
    return rows.map((r) => normalizeRoom(r, hotelId));
  } catch {
    return [];
  }
}

export interface RoomInput {
  name: string;
  basePrice: number;
  maxGuests: number;
  totalUnits: number;
}

export async function createRoom(hotelId: string, input: RoomInput): Promise<Room> {
  if (!isSafeId(hotelId)) throw new Error("Invalid hotel id");
  const raw = await apiFetch<RawRoom>(`/hotels/${encodeURIComponent(hotelId)}/rooms`, {
    method: "POST",
    body: JSON.stringify({
      name: input.name,
      base_price: input.basePrice,
      max_guests: input.maxGuests,
      total_units: input.totalUnits,
    }),
  });
  clearHotelsCache();
  return normalizeRoom(raw, hotelId);
}

export async function updateRoom(roomId: string, patch: Partial<RoomInput>): Promise<Room> {
  if (!isSafeId(roomId)) throw new Error("Invalid room id");
  const body: Record<string, unknown> = {};
  if (patch.name !== undefined) body.name = patch.name;
  if (patch.basePrice !== undefined) body.base_price = patch.basePrice;
  if (patch.maxGuests !== undefined) body.max_guests = patch.maxGuests;
  if (patch.totalUnits !== undefined) body.total_units = patch.totalUnits;
  const raw = await apiFetch<RawRoom>(`/rooms/${encodeURIComponent(roomId)}`, {
    method: "PATCH",
    body: JSON.stringify(body),
  });
  clearHotelsCache();
  return normalizeRoom(raw);
}

export async function deleteRoom(roomId: string): Promise<void> {
  if (!isSafeId(roomId)) throw new Error("Invalid room id");
  await apiFetch<void>(`/rooms/${encodeURIComponent(roomId)}`, { method: "DELETE" });
  clearHotelsCache();
}

export interface CreateBookingPayload {
  hotelId: string;
  /** Room to book (from getHotelRooms). */
  roomId?: string;
  checkIn: string;
  checkOut: string;
  guests: number;
  guestName: string;
  guestEmail: string;
  guestPhone: string;
  paymentMethod: "eSewa" | "Khalti" | "Card";
}

export async function createBooking(payload: CreateBookingPayload): Promise<Booking> {
  if (!payload.roomId) throw new Error("Please choose a room.");
  const raw = await apiFetch<RawBooking>("/bookings", {
    method: "POST",
    body: JSON.stringify({
      room_id: payload.roomId,
      check_in: payload.checkIn,
      check_out: payload.checkOut,
      guests: payload.guests,
    }),
  });
  return normalizeBooking(raw);
}

// ---------------------------------------------------------------------------
// Admin API
// ---------------------------------------------------------------------------
// Every admin call goes through adminRequest(): real errors from the server
// (401, 403, 404, 500...) propagate so the UI can show a readable error.

async function adminRequest<T>(real: () => Promise<T>): Promise<T> {
  return real();
}

/** Builds /admin/<resource>/<id> and refuses ids that aren't path-safe. */
function adminPath(resource: string, id?: string, suffix = ""): string {
  if (id === undefined) return `/admin/${resource}`;
  if (!isSafeId(id)) throw new Error("Invalid id");
  return `/admin/${resource}/${encodeURIComponent(id)}${suffix}`;
}

/**
 * Asks the server whether this session really is an admin. The role saved in
 * the browser can be edited by anyone, so the admin pages only open after the
 * server confirms it (GET /auth/me must return { role }).
 */
export async function verifyAdminAccess(): Promise<boolean> {
  try {
    const me = await apiFetch<{ role?: string }>("/auth/me");
    return me.role === "admin";
  } catch {
    // A failed or unreachable server never grants admin access.
    return false;
  }
}

// ----- Activity log ---------------------------------------------------------
// The real log is written by the backend; it knows who really did what.

export function getActivityLog(): Promise<ActivityEntry[]> {
  return adminRequest(() => apiFetch<ActivityEntry[]>(adminPath("activity")));
}

// ----- Unified inbox --------------------------------------------------------
// Mirrors chat.Conversation. There is no Unread/Open/Resolved workflow.

export interface InboxQuery {
  q?: string;
  channel?: InboxChannel | "All";
}

/**
 * Backend responses are snake_case (contact_name, last_message_at, email/phone,
 * int ids); normalize them into the InboxThread shape the UI reads.
 */
interface RawInboxRow extends Partial<InboxThread> {
  email?: string;
  phone?: string;
  contact_name?: string;
  last_message_at?: string;
  created_at?: string;
  updated_at?: string;
}

function normalizeInbox(raw: RawInboxRow): InboxThread {
  return {
    id: String(raw.id ?? ""),
    channel: raw.channel ?? "Website",
    contactName: raw.contact_name ?? raw.contactName ?? "Guest",
    contactEmail: raw.contactEmail ?? raw.email ?? "",
    contactPhone: raw.contactPhone ?? raw.phone ?? "",
    note: raw.note ?? "",
    lastMessageAt: raw.lastMessageAt ?? raw.last_message_at ?? raw.updated_at ?? "",
    snippet: raw.snippet ?? "",
    createdAt: raw.createdAt ?? raw.created_at ?? "",
    updatedAt: raw.updatedAt ?? raw.updated_at ?? "",
    entries: raw.entries ?? [],
  };
}

export function getInboxMessages(query: InboxQuery = {}): Promise<InboxListItem[]> {
  const params = new URLSearchParams();
  if (query.q?.trim()) params.set("q", query.q.trim());
  if (query.channel && query.channel !== "All") params.set("channel", query.channel);
  const qs = params.toString();
  return adminRequest(() =>
    apiFetch<RawInboxRow[]>(`${adminPath("inbox")}${qs ? `?${qs}` : ""}`).then(
      (rows) => rows.map(normalizeInbox),
    ),
  );
}

export function getInboxThread(threadId: string): Promise<InboxThread> {
  return adminRequest(() =>
    apiFetch<RawInboxRow>(adminPath("inbox", threadId)).then(normalizeInbox),
  );
}

/**
 * Subscribe to the admin inbox event stream (Django SSE, Bearer auth). On every
 * `refresh` frame the server has observed a new message somewhere in the inbox,
 * so the caller re-fetches its list + selected thread. The connection idles
 * ~25s server-side, so this reconnects after each `done` until aborted.
 */
export function subscribeInboxEvents(onRefresh: () => void, signal: AbortSignal): void {
  const sleep = (ms: number) =>
    new Promise<void>((resolve) => {
      const handle = window.setTimeout(resolve, ms);
      signal.addEventListener("abort", () => window.clearTimeout(handle), { once: true });
    });

  (async () => {
    // Same 401 handling as apiFetch: refresh once, retry, otherwise end the
    // session instead of silently reconnecting with a dead token forever.
    const openStream = () =>
      fetch(`${API_BASE_URL}/admin/inbox/events`, {
        headers: { Authorization: `Bearer ${getAccessToken() ?? ""}` },
        cache: "no-store",
        signal,
      });

    while (!signal.aborted) {
      let reconnectIn = 3000;
      try {
        let res = await openStream();
        if (res.status === 401) {
          const refreshed = await refreshAccessToken();
          if (!refreshed) {
            clearSession();
            return;
          }
          res = await openStream();
        }
        if (res.status === 401) {
          clearSession();
          return;
        }
        if (!res.ok || !res.body) {
          await sleep(10_000);
          continue;
        }
        const reader = res.body.getReader();
        const decoder = new TextDecoder();
        let buffer = "";
        let ended = false;
        while (!signal.aborted && !ended) {
          const { done, value } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });
          let frameEnd: number;
          while ((frameEnd = buffer.indexOf("\n\n")) !== -1) {
            const frame = buffer.slice(0, frameEnd);
            buffer = buffer.slice(frameEnd + 2);
            const dataLine = frame.split("\n").find((l) => l.startsWith("data:"));
            if (!dataLine) continue;
            let event: { type?: string };
            try {
              event = JSON.parse(dataLine.slice(5).trim()) as { type?: string };
            } catch {
              continue;
            }
            if (event.type === "refresh") onRefresh();
            else if (event.type === "done") ended = true;
          }
        }
      } catch {
        reconnectIn = 10_000;
      }
      await sleep(reconnectIn);
    }
  })();
}

export function sendReply(threadId: string, body: string): Promise<InboxThread> {
  const text = body.trim();
  if (!text || text.length > LIMITS.replyBody) {
    return Promise.reject(new Error(`Reply must be 1-${LIMITS.replyBody} characters`));
  }
  return adminRequest(() =>
    apiFetch<RawInboxRow>(adminPath("inbox", threadId, "/replies"), {
      method: "POST",
      body: JSON.stringify({ content: text }),
    }).then(normalizeInbox),
  );
}

// ----- Training / hotel documents ------------------------------------------
// Mirrors document_ingestion.ReferenceDocument. Statuses stay lower-case so
// the API needs no mapping layer; use docStatusLabel() for display.

/**
 * The backend emits snake_case rows (file_name, file_size, chunk_count,
 * created_at, error); the UI reads camelCase. Map one shape onto the other.
 */
interface RawDocument {
  id: string;
  file_name?: string;
  file_type?: string;
  file_size?: number;
  status?: string;
  error?: string | null;
  chunk_count?: number;
  created_at?: string;
  updated_at?: string;
}

function normalizeDocument(raw: RawDocument): TrainingDocument {
  const name = raw.file_name ?? "";
  return {
    id: raw.id,
    name,
    fileType: (raw.file_type as TrainingDocument["fileType"]) ?? "txt",
    sizeBytes: raw.file_size ?? 0,
    status: (raw.status as TrainingDocumentStatus) ?? "pending",
    uploadedAt: raw.created_at ?? raw.updated_at ?? "",
    errorMessage: raw.error || undefined,
    chunkCount: raw.chunk_count ?? 0,
  };
}

interface RawDocumentDetail extends RawDocument {
  chunks?: TrainingChunk[];
}

function normalizeDocumentDetail(raw: RawDocumentDetail): TrainingDocumentDetail {
  return { ...normalizeDocument(raw), chunks: raw.chunks ?? [] };
}

export function getTrainingDocuments(): Promise<TrainingDocument[]> {
  return adminRequest(() =>
    apiFetch<RawDocument[]>(adminPath("documents")).then((rows) => rows.map(normalizeDocument)),
  );
}

export function getTrainingDocumentContent(id: string): Promise<TrainingDocumentDetail> {
  return adminRequest(() =>
    apiFetch<RawDocumentDetail>(adminPath("documents", id, "/content")).then(normalizeDocumentDetail),
  );
}

/** Re-queues a document for training; the worker picks it up and moves it to ready. */
export function trainTrainingDocument(id: string): Promise<TrainingDocument> {
  return adminRequest(() =>
    apiFetch<RawDocument>(adminPath("documents", id, "/train"), { method: "POST" }).then(normalizeDocument),
  );
}

/**
 * Uploads files as multipart/form-data (field name: "files"). Can't use
 * apiFetch because it forces a JSON Content-Type; the browser must set the
 * multipart boundary itself.
 */
export function uploadTrainingDocuments(files: File[]): Promise<TrainingDocument[]> {
  return adminRequest(async () => {
    const hadToken = Boolean(getAccessToken());
    const form = new FormData();
    files.forEach((file) => form.append("files", file, sanitizeFileName(file.name)));
    const postForm = () =>
      fetch(`${API_BASE_URL}${adminPath("documents")}`, {
        method: "POST",
        headers: getAccessToken() ? { Authorization: `Bearer ${getAccessToken()}` } : {},
        body: form,
      });
    let res = await postForm();
    if (res.status === 401 && hadToken) {
      const refreshed = await refreshAccessToken();
      if (refreshed) {
        res = await postForm();
      } else {
        clearSession();
      }
    }
    if (!res.ok) {
      let body: unknown = null;
      try {
        body = await res.json();
      } catch {
        // no JSON body
      }
      throw new ApiError(
        apiErrorMessage(body) ?? `Upload failed (${res.status})`,
        res.status,
        body,
      );
    }
    return ((await res.json()) as RawDocument[]).map(normalizeDocument);
  });
}

export function deleteTrainingDocument(id: string): Promise<void> {
  return adminRequest(() => apiFetch<void>(adminPath("documents", id), { method: "DELETE" }));
}

// ----- Hotels ---------------------------------------------------------------

export function getAdminHotels(): Promise<AdminHotel[]> {
  return adminRequest(() => apiFetch<AdminHotel[]>(adminPath("hotels")));
}

export function getAdminHotel(id: string): Promise<AdminHotel | null> {
  return adminRequest(async () => {
    try {
      return await apiFetch<AdminHotel>(adminPath("hotels", id));
    } catch (err) {
      if (err instanceof ApiError && err.status === 404) return null;
      throw err;
    }
  });
}

// The backend derives startingPrice from rooms; never send it from the hotel
// form, even though the legacy AdminHotelInput type still requires the field.
function adminHotelPayload(input: AdminHotelInput) {
  const { name, location, propertyType, description, amenities, status } = input;
  return { name, location, propertyType, description, amenities, status };
}

function adminHotelPatchPayload(input: Partial<AdminHotelInput>) {
  const payload: Partial<AdminHotelInput> = {};
  if (input.name !== undefined) payload.name = input.name;
  if (input.location !== undefined) payload.location = input.location;
  if (input.propertyType !== undefined) payload.propertyType = input.propertyType;
  if (input.description !== undefined) payload.description = input.description;
  if (input.amenities !== undefined) payload.amenities = input.amenities;
  if (input.status !== undefined) payload.status = input.status;
  return payload;
}

export function createAdminHotel(input: AdminHotelInput): Promise<AdminHotel> {
  return adminRequest(() =>
    apiFetch<AdminHotel>(adminPath("hotels"), {
      method: "POST",
      body: JSON.stringify(adminHotelPayload(input)),
    }),
  );
}

export function updateAdminHotel(
  id: string,
  input: Partial<AdminHotelInput>,
): Promise<AdminHotel> {
  return adminRequest(() =>
    apiFetch<AdminHotel>(adminPath("hotels", id), {
      method: "PATCH",
      body: JSON.stringify(adminHotelPatchPayload(input)),
    }),
  );
}

export function deleteAdminHotel(id: string): Promise<void> {
  return adminRequest(() => apiFetch<void>(adminPath("hotels", id), { method: "DELETE" }));
}

// ----- Bookings and revenue -------------------------------------------------

export function getAdminBookings(): Promise<AdminBooking[]> {
  return adminRequest(() => apiFetch<AdminBooking[]>(adminPath("bookings")));
}

export function getRevenueSummary(): Promise<RevenueSummary> {
  return adminRequest(() => apiFetch<RevenueSummary>(adminPath("revenue")));
}

// ----- Review moderation ----------------------------------------------------
// GET /reviews returns every review for a staff user (own reviews otherwise),
// and DELETE /reviews/{id} is allowed for the owner or staff.

export interface AdminReview {
  id: string;
  hotelId: string;
  hotelName: string;
  rating: number;
  comment: string;
  createdAt: string;
}

interface RawAdminReview {
  id: string | number;
  hotel_id?: string | number;
  rating?: number | string;
  comment?: string;
  created_at?: string;
}

export async function getAdminReviews(): Promise<AdminReview[]> {
  return adminRequest(async () => {
    const rows: RawAdminReview[] = [];
    for (let page = 1; page <= 10; page++) {
      const data = await apiFetch<
        RawAdminReview[] | { results?: RawAdminReview[]; next?: string | null }
      >(`/reviews?page_size=100&page=${page}`);
      if (Array.isArray(data)) {
        rows.push(...data);
        break;
      }
      const pageRows = data.results ?? [];
      rows.push(...pageRows);
      if (!data.next || pageRows.length === 0) break;
    }

    // Resolve hotel names from the admin list; fall back to the public list,
    // then to "Hotel #id" when a hotel is not visible to this account.
    const names = new Map<string, string>();
    const adminHotels = await getAdminHotels().catch(() => []);
    for (const hotel of adminHotels) names.set(String(hotel.id), hotel.name);
    if (rows.some((row) => row.hotel_id !== undefined && !names.has(String(row.hotel_id)))) {
      const publicHotels = await getHotels().catch(() => []);
      for (const hotel of publicHotels) {
        if (!names.has(String(hotel.id))) names.set(String(hotel.id), hotel.name);
      }
    }

    const reviews: AdminReview[] = rows.map((raw) => {
      const hotelId = String(raw.hotel_id ?? "");
      return {
        id: String(raw.id),
        hotelId,
        hotelName: names.get(hotelId) ?? `Hotel #${hotelId || "?"}`,
        rating: Number(raw.rating ?? 0),
        comment: raw.comment ?? "",
        createdAt: raw.created_at ?? "",
      };
    });

    return reviews.sort((a, b) => {
      const aTime = Date.parse(a.createdAt);
      const bTime = Date.parse(b.createdAt);
      const aValid = Number.isFinite(aTime);
      const bValid = Number.isFinite(bTime);
      if (aValid && bValid && aTime !== bTime) return bTime - aTime;
      if (aValid !== bValid) return aValid ? -1 : 1;
      return 0;
    });
  });
}

/** Deletes a review (staff only in the admin UI). Resolves on 204. */
export async function deleteReview(id: string): Promise<void> {
  if (!isSafeId(id)) throw new Error("Invalid review id");
  await adminRequest(() =>
    apiFetch<void>(`/reviews/${encodeURIComponent(id)}`, { method: "DELETE" }),
  );
}

// ----- Media: hotel photos/video and the guest reel feed --------------------
// The backend endpoints are described in BACKEND-MEDIA-CONTRACT.md. Until they
// exist, reads degrade to null/[] and uploads report a friendly message.

export const MEDIA_UNAVAILABLE_MESSAGE =
  "Uploads are not available yet. Please try again later.";

interface RawMediaPhoto {
  id?: string | number;
  url?: string;
  image?: string;
  photo?: string;
  position?: number | string;
  order?: number | string;
  alt?: string;
}

interface RawMediaVideo {
  id?: string | number;
  url?: string;
  video?: string;
  poster?: string;
  poster_url?: string;
  caption?: string;
}

interface RawHotelMedia {
  photos?: (RawMediaPhoto | string)[];
  images?: (RawMediaPhoto | string)[];
  video?: RawMediaVideo | string | null;
}

function normalizeHotelPhoto(raw: RawMediaPhoto | string, index: number): HotelPhoto | null {
  const value = typeof raw === "string" ? { url: raw } : raw;
  if (!value.url) return null;
  const alt = typeof value.alt === "string" && value.alt.trim() ? value.alt : undefined;
  return {
    id: String(value.id ?? `photo-${index}`),
    url: value.url,
    // Backend sends `order`; `position` is the legacy fallback.
    position: Number(value.order ?? value.position ?? index),
    ...(alt ? { alt } : {}),
  };
}

function normalizeHotelVideo(raw: RawMediaVideo | string | null | undefined): HotelVideo | null {
  if (!raw) return null;
  if (typeof raw === "string") return { url: raw };
  const url = raw.url ?? raw.video;
  if (!url) return null;
  const posterUrl = raw.poster_url ?? raw.poster;
  return {
    ...(raw.id !== undefined ? { id: String(raw.id) } : {}),
    url,
    ...(posterUrl ? { posterUrl } : {}),
    ...(raw.caption ? { caption: raw.caption } : {}),
  };
}

/** Hotel photos + video. Returns null when the endpoint (or the media) is absent. */
export async function getHotelMedia(hotelId: string): Promise<HotelMediaApi | null> {
  try {
    const data = await apiFetch<RawHotelMedia>(
      `/hotels/${encodeURIComponent(hotelId)}/media`,
    );
    const rows = data.photos ?? data.images ?? [];
    const photos = rows
      .map(normalizeHotelPhoto)
      .filter((photo): photo is HotelPhoto => photo !== null)
      .sort((a, b) => a.position - b.position);
    const video = normalizeHotelVideo(data.video);
    if (photos.length === 0 && !video) return null;
    return { photos, video };
  } catch (err) {
    if (err instanceof ApiError && err.status === 404) return null;
    throw err;
  }
}

// Hotel cards need a cover, but the list API has no image yet. Cache each
// hotel's cover and cap concurrent media requests so a grid of 20 cards can't
// fire 20 requests at once. Failures are retried after a minute.
interface CoverResult {
  value: string | null;
  expiresAt?: number;
}

const coverCache = new Map<string, Promise<string | null> | CoverResult>();
const coverQueue: Array<() => void> = [];
const COVER_CONCURRENCY = 4;
const COVER_FAILURE_TTL_MS = 60_000;
let activeCoverRequests = 0;

function runWithCoverLimit<T>(task: () => Promise<T>): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const run = () => {
      activeCoverRequests += 1;
      task().then(resolve, reject).finally(() => {
        activeCoverRequests -= 1;
        const next = coverQueue.shift();
        if (next) next();
      });
    };
    if (activeCoverRequests < COVER_CONCURRENCY) run();
    else coverQueue.push(run);
  });
}

/** Cover URL for one hotel: first photo, else the video poster, else null. */
export function getHotelCover(hotelId: string): Promise<string | null> {
  const cached = coverCache.get(hotelId);
  if (cached && !(cached instanceof Promise)) {
    if (cached.expiresAt === undefined || cached.expiresAt > Date.now()) {
      return Promise.resolve(cached.value);
    }
  }
  if (cached instanceof Promise) return cached;

  const promise = runWithCoverLimit(async () => {
    try {
      const media = await getHotelMedia(hotelId);
      const value = media?.photos[0]?.url ?? media?.video?.posterUrl ?? null;
      coverCache.set(hotelId, { value });
      return value;
    } catch {
      coverCache.set(hotelId, {
        value: null,
        expiresAt: Date.now() + COVER_FAILURE_TTL_MS,
      });
      return null;
    }
  });
  coverCache.set(hotelId, promise);
  return promise;
}

function clearHotelCoverCache(hotelId: string): void {
  coverCache.delete(hotelId);
}

interface RawReel {
  id?: string | number;
  hotel_id?: string | number;
  hotelId?: string | number;
  hotel_name?: string;
  hotelName?: string;
  location?: string;
  video_url?: string;
  videoUrl?: string;
  video?: string;
  url?: string;
  poster_url?: string;
  posterUrl?: string;
  poster?: string;
  thumbnail_url?: string;
  min_price?: number | string | null;
  starting_price?: number | string | null;
  startingPrice?: number | string | null;
  price?: number | string | null;
  caption?: string;
  title?: string;
  likes_count?: number | string | null;
  comments_count?: number | string | null;
  views_count?: number | string | null;
  liked_by_me?: boolean | null;
}

/** Turns a backend count into a number, or undefined when the API omitted it. */
function optionalCount(value: number | string | null | undefined): number | undefined {
  if (value === null || value === undefined || value === "") return undefined;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : undefined;
}

function normalizeReel(raw: RawReel): Reel | null {
  const videoUrl = raw.video_url ?? raw.videoUrl ?? raw.video ?? raw.url;
  if (!videoUrl) return null;
  const hotelId = String(raw.hotel_id ?? raw.hotelId ?? "");
  const priceValue = raw.min_price ?? raw.starting_price ?? raw.startingPrice ?? raw.price;
  const startingPrice = priceValue === null || priceValue === undefined ? undefined : Number(priceValue);
  const likes = optionalCount(raw.likes_count);
  const comments = optionalCount(raw.comments_count);
  const views = optionalCount(raw.views_count);
  return {
    id: String(raw.id ?? (hotelId || videoUrl)),
    hotelId,
    hotelName: raw.hotel_name ?? raw.hotelName ?? "",
    location: raw.location ?? "",
    videoUrl,
    posterUrl: raw.poster_url ?? raw.posterUrl ?? raw.poster ?? raw.thumbnail_url ?? "",
    startingPrice: Number.isFinite(startingPrice) ? startingPrice : undefined,
    caption: raw.caption ?? raw.title,
    ...(likes !== undefined ? { likes } : {}),
    ...(comments !== undefined ? { comments } : {}),
    ...(views !== undefined ? { views } : {}),
    ...(typeof raw.liked_by_me === "boolean" ? { likedByMe: raw.liked_by_me } : {}),
  };
}

/**
 * GET /api/reels is limit-based and unpaginated (the ranking engine ignores
 * `page`), so a paging loop would only repeat the same rows.
 */
async function fetchReelRows(limit: number): Promise<RawReel[]> {
  const data = await apiFetch<RawReel[] | { results?: RawReel[] }>(
    `/reels?limit=${Math.max(1, Math.min(50, limit))}`,
  );
  return Array.isArray(data) ? data : (data.results ?? []);
}

function normalizeReels(rows: RawReel[]): Reel[] {
  return rows
    .map(normalizeReel)
    .filter((reel): reel is Reel => reel !== null);
}

/** Guest video feed. The backend clamps `limit` to 1–50. */
export async function getReels(limit = 20): Promise<Reel[]> {
  try {
    const rows = await fetchReelRows(limit);
    return normalizeReels(rows).slice(0, limit);
  } catch (err) {
    if (
      err instanceof ApiError &&
      (err.status === 404 || err.status === 405 || err.status === 501)
    ) {
      return [];
    }
    throw err;
  }
}

/** Reels for the admin overview (the backend caps a single request at 50). */
async function getAllReels(): Promise<Reel[]> {
  try {
    const rows = await fetchReelRows(50);
    return normalizeReels(rows);
  } catch (err) {
    if (
      err instanceof ApiError &&
      (err.status === 404 || err.status === 405 || err.status === 501)
    ) {
      return [];
    }
    throw err;
  }
}

const ANON_KEY_STORAGE_KEY = "sansaaric-anon";

/** UUID v4, with a fallback for non-secure origins without crypto.randomUUID. */
function newUuid(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, (char) => {
    const value = (Math.random() * 16) | 0;
    return (char === "x" ? value : (value & 0x3) | 0x8).toString(16);
  });
}

function getOrCreateAnonKey(): string {
  if (typeof localStorage === "undefined") return "";
  let key = localStorage.getItem(ANON_KEY_STORAGE_KEY);
  if (!key) {
    key = newUuid();
    try {
      localStorage.setItem(ANON_KEY_STORAGE_KEY, key);
    } catch {
      // localStorage may be blocked; key is still used for this session only.
    }
  }
  return key;
}

interface PendingEvent {
  id: string;
  item_type: "hotel" | "reel";
  item_id: string;
  action: string;
  context: Record<string, unknown>;
}

const pendingEvents: PendingEvent[] = [];
const MAX_EVENT_BATCH = 50;
const EVENT_FLUSH_MS = 1000;
let eventFlushTimer: ReturnType<typeof setTimeout> | null = null;

function scheduleEventFlush(): void {
  if (eventFlushTimer !== null) return;
  eventFlushTimer = setTimeout(() => {
    eventFlushTimer = null;
    void flushEvents();
  }, EVENT_FLUSH_MS);
}

async function flushEvents(): Promise<void> {
  if (eventFlushTimer !== null) {
    clearTimeout(eventFlushTimer);
    eventFlushTimer = null;
  }
  const events = pendingEvents.splice(0, MAX_EVENT_BATCH);
  if (events.length === 0) return;
  try {
    // Reuse apiFetch so an expired token is refreshed and the batch retried.
    const headers: Record<string, string> = {};
    if (!getAccessToken()) headers["X-Anon-Key"] = getOrCreateAnonKey();
    // API_BASE_URL already ends in `/api`; `/api/events` would double it.
    await apiFetch<void>("/events", {
      method: "POST",
      headers,
      body: JSON.stringify({ events }),
    });
  } catch {
    // Fire-and-forget: tracking must never break the UI.
  }
  if (pendingEvents.length > 0) scheduleEventFlush();
}

/** Queue one registered engagement event; batches of 50 flush after ~1s. */
export async function trackEvent(
  itemType: "hotel" | "reel",
  itemId: string,
  action: string,
  context?: Record<string, unknown>,
): Promise<void> {
  pendingEvents.push({
    id: newUuid(),
    item_type: itemType,
    item_id: itemId,
    action,
    context: context ?? {},
  });
  if (pendingEvents.length >= MAX_EVENT_BATCH) void flushEvents();
  else scheduleEventFlush();
}

/** Track a reel engagement event (reels are keyed by hotel id on the backend). */
export function trackReelEvent(
  itemId: string,
  action: string,
  context?: Record<string, unknown>,
): Promise<void> {
  return trackEvent("reel", itemId, action, context);
}

function mediaUnavailable(err: unknown): never {
  if (
    err instanceof ApiError &&
    (err.status === 404 || err.status === 405 || err.status === 501)
  ) {
    throw new ApiError(MEDIA_UNAVAILABLE_MESSAGE, err.status, err.body);
  }
  throw err;
}

function parseResponseBody(text: string): unknown {
  if (!text) return null;
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return null;
  }
}

/**
 * POSTs multipart form data and reports upload progress. Mirrors the token and
 * 401-refresh handling of uploadTrainingDocuments().
 */
function xhrUpload<T>(
  path: string,
  form: FormData,
  onProgress?: (percent: number) => void,
): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("POST", `${API_BASE_URL}${path}`);
    const token = getAccessToken();
    if (token) xhr.setRequestHeader("Authorization", `Bearer ${token}`);

    if (onProgress) {
      xhr.upload.onprogress = (event) => {
        if (event.lengthComputable) {
          onProgress(Math.round((event.loaded / event.total) * 100));
        }
      };
    }

    xhr.onerror = () =>
      reject(
        new ApiError(
          "Can't reach the server. Check your connection and try again.",
          0,
          null,
        ),
      );

    xhr.onload = () => {
      const body = parseResponseBody(xhr.responseText);
      if (xhr.status >= 200 && xhr.status < 300) {
        onProgress?.(100);
        resolve(body as T);
      } else {
        reject(
          new ApiError(
            apiErrorMessage(body) ?? `Upload failed (${xhr.status})`,
            xhr.status,
            body,
          ),
        );
      }
    };

    xhr.send(form);
  });
}

async function adminUpload<T>(
  path: string,
  form: FormData,
  onProgress?: (percent: number) => void,
): Promise<T> {
  return adminRequest(async () => {
    const hadToken = Boolean(getAccessToken());
    try {
      return await xhrUpload<T>(path, form, onProgress);
    } catch (err) {
      // The body is a FormData built by the caller; it can be sent again.
      if (err instanceof ApiError && err.status === 401 && hadToken) {
        const refreshed = await refreshAccessToken();
        if (refreshed) return xhrUpload<T>(path, form, onProgress);
        clearSession();
      }
      throw err;
    }
  });
}

export async function uploadHotelPhoto(
  hotelId: string,
  file: File,
  alt?: string,
  onProgress?: (percent: number) => void,
): Promise<HotelPhoto | null> {
  const path = adminPath("hotels", hotelId, "/photos");
  const form = new FormData();
  form.append("file", file, sanitizeFileName(file.name));
  const trimmedAlt = alt?.trim();
  if (trimmedAlt) form.append("alt", trimmedAlt);
  try {
    const raw = await adminUpload<RawMediaPhoto | null>(path, form, onProgress);
    if (raw) clearHotelCoverCache(hotelId);
    return raw ? normalizeHotelPhoto(raw, 0) : null;
  } catch (err) {
    mediaUnavailable(err);
  }
}

export async function deleteHotelPhoto(hotelId: string, photoId: string): Promise<void> {
  if (!isSafeId(photoId)) throw new Error("Invalid photo id");
  const path = adminPath("hotels", hotelId, `/photos/${encodeURIComponent(photoId)}`);
  try {
    await adminRequest(() => apiFetch<void>(path, { method: "DELETE" }));
    clearHotelCoverCache(hotelId);
  } catch (err) {
    mediaUnavailable(err);
  }
}

export async function reorderHotelPhotos(hotelId: string, ids: string[]): Promise<void> {
  if (ids.some((id) => !isSafeId(id))) throw new Error("Invalid photo id");
  const numericIds = ids.map(Number);
  if (numericIds.some((id) => !Number.isInteger(id))) throw new Error("Invalid photo id");
  const path = adminPath("hotels", hotelId, "/photos/order");
  try {
    await adminRequest(() =>
      apiFetch<void>(path, { method: "PATCH", body: JSON.stringify({ ids: numericIds }) }),
    );
    clearHotelCoverCache(hotelId);
  } catch (err) {
    mediaUnavailable(err);
  }
}

export interface UploadHotelVideoOptions {
  /** Optional poster image shown before the video plays. */
  poster?: File | null;
  /** Optional caption (max 500 characters, enforced by the backend). */
  caption?: string;
  onProgress?: (percent: number) => void;
}

export async function uploadHotelVideo(
  hotelId: string,
  file: File,
  options: UploadHotelVideoOptions = {},
): Promise<HotelVideo | null> {
  const path = adminPath("hotels", hotelId, "/video");
  const form = new FormData();
  form.append("file", file, sanitizeFileName(file.name));
  if (options.poster) {
    form.append("poster", options.poster, sanitizeFileName(options.poster.name));
  }
  const caption = options.caption?.trim();
  if (caption) form.append("caption", caption);
  try {
    const raw = await adminUpload<RawMediaVideo | null>(path, form, options.onProgress);
    if (raw) clearHotelCoverCache(hotelId);
    return normalizeHotelVideo(raw ?? null);
  } catch (err) {
    mediaUnavailable(err);
  }
}

export async function deleteHotelVideo(hotelId: string): Promise<void> {
  const path = adminPath("hotels", hotelId, "/video");
  try {
    await adminRequest(() => apiFetch<void>(path, { method: "DELETE" }));
    clearHotelCoverCache(hotelId);
  } catch (err) {
    mediaUnavailable(err);
  }
}

// ----- Reels: likes, comments, views (BACKEND-REELS-CONTRACT.md) -----------
// The backend may not ship these yet. Callers check isReelsFeatureUnavailable()
// on the caught error and hide the feature instead of showing fake numbers.

export function isReelsFeatureUnavailable(err: unknown): boolean {
  return (
    err instanceof ApiError &&
    (err.status === 404 || err.status === 405 || err.status === 501)
  );
}

export const REELS_UNAVAILABLE_MESSAGE = "Not available yet.";

interface RawReelComment {
  id: string | number;
  text?: string;
  created_at?: string;
  author_name?: string;
  author_email?: string;
  is_own?: boolean;
}

function normalizeReelComment(raw: RawReelComment): ReelComment {
  return {
    id: String(raw.id),
    text: raw.text ?? "",
    createdAt: raw.created_at ?? "",
    authorName: raw.author_name ?? "Guest",
    ...(raw.author_email ? { authorEmail: raw.author_email } : {}),
    ...(typeof raw.is_own === "boolean" ? { isOwn: raw.is_own } : {}),
  };
}

interface ReelCommentPage<T> {
  rows: T[];
  hasMore: boolean;
}

async function fetchReelCommentPage<T>(
  path: string,
  page: number,
  pageSize: number,
): Promise<ReelCommentPage<T>> {
  const data = await apiFetch<T[] | { results?: T[]; next?: string | null }>(
    `${path}?page=${page}&page_size=${pageSize}`,
  );
  if (Array.isArray(data)) return { rows: data, hasMore: false };
  const rows = data.results ?? [];
  return { rows, hasMore: Boolean(data.next) && rows.length > 0 };
}

/** One page of a reel's comments, newest first (public: no email field). */
export async function getReelComments(
  reelId: string,
  page = 1,
  pageSize = 20,
): Promise<{ comments: ReelComment[]; hasMore: boolean }> {
  if (!isSafeId(reelId)) throw new Error("Invalid reel id");
  const result = await fetchReelCommentPage<RawReelComment>(
    `/reels/${encodeURIComponent(reelId)}/comments`,
    page,
    pageSize,
  );
  return { comments: result.rows.map(normalizeReelComment), hasMore: result.hasMore };
}

export async function createReelComment(reelId: string, text: string): Promise<ReelComment> {
  if (!isSafeId(reelId)) throw new Error("Invalid reel id");
  const body = text.trim();
  if (body.length < 1 || body.length > 300) {
    throw new Error("Comment must be 1-300 characters.");
  }
  const raw = await apiFetch<RawReelComment>(
    `/reels/${encodeURIComponent(reelId)}/comments`,
    { method: "POST", body: JSON.stringify({ text: body }) },
  );
  return normalizeReelComment(raw);
}

export async function deleteReelComment(reelId: string, commentId: string): Promise<void> {
  if (!isSafeId(reelId) || !isSafeId(commentId)) throw new Error("Invalid id");
  await apiFetch<void>(
    `/reels/${encodeURIComponent(reelId)}/comments/${encodeURIComponent(commentId)}`,
    { method: "DELETE" },
  );
}

/**
 * `reelId` is the reel's hotel id (the backend addresses a reel by `hotel_id`).
 * Liking twice is fine; the response is the fresh count.
 */
export async function likeReel(reelId: string): Promise<number> {
  if (!isSafeId(reelId)) throw new Error("Invalid reel id");
  const data = await apiFetch<{ likes?: number | string }>(
    `/reels/${encodeURIComponent(reelId)}/like`,
    { method: "POST" },
  );
  return Number(data?.likes ?? 0);
}

export async function unlikeReel(reelId: string): Promise<number> {
  if (!isSafeId(reelId)) throw new Error("Invalid reel id");
  const data = await apiFetch<{ likes?: number | string }>(
    `/reels/${encodeURIComponent(reelId)}/like`,
    { method: "DELETE" },
  );
  return Number(data?.likes ?? 0);
}

// Views are not a dedicated route: the backend records them through the
// tracked-event intake (`trackReelEvent(id, "view")`), so there is no
// `/reels/{id}/view` helper.

/** Every page of the staff comment list (includes author_email). */
export async function getAdminReelComments(reelId: string): Promise<ReelComment[]> {
  if (!isSafeId(reelId)) throw new Error("Invalid reel id");
  return adminRequest(async () => {
    const all: ReelComment[] = [];
    for (let page = 1; page <= 20; page++) {
      const result = await fetchReelCommentPage<RawReelComment>(
        `/admin/reels/${encodeURIComponent(reelId)}/comments`,
        page,
        100,
      );
      all.push(...result.rows.map(normalizeReelComment));
      if (!result.hasMore) break;
    }
    return all;
  });
}

export async function deleteAdminReelComment(
  reelId: string,
  commentId: string,
): Promise<void> {
  if (!isSafeId(reelId) || !isSafeId(commentId)) throw new Error("Invalid id");
  await adminRequest(() =>
    apiFetch<void>(
      `/admin/reels/${encodeURIComponent(reelId)}/comments/${encodeURIComponent(commentId)}`,
      { method: "DELETE" },
    ),
  );
}

/** Runs `task` over `items` with at most `limit` promises in flight. */
async function mapWithConcurrency<T, R>(
  items: T[],
  limit: number,
  task: (item: T) => Promise<R>,
): Promise<R[]> {
  const results = new Array<R>(items.length);
  let next = 0;
  async function worker() {
    while (next < items.length) {
      const index = next++;
      results[index] = await task(items[index]);
    }
  }
  const workers = Array.from({ length: Math.min(limit, items.length) }, () => worker());
  await Promise.all(workers);
  return results;
}

/**
 * Admin reels overview: every hotel plus its video (one video per hotel).
 * Media is fetched at most 5 hotels at a time; a failed media request marks
 * only that row (`error: true`) instead of failing the whole page.
 */
export async function getAdminReelsOverview(): Promise<AdminReelRow[]> {
  const hotels = await getAdminHotels();
  // Counts are only added when GET /reels sends them (it may not, yet).
  const counts = new Map<string, { likes?: number; comments?: number; views?: number }>();
  await getAllReels()
    .then((reels) => {
      for (const reel of reels) {
        counts.set(reel.id, {
          ...(reel.likes !== undefined ? { likes: reel.likes } : {}),
          ...(reel.comments !== undefined ? { comments: reel.comments } : {}),
          ...(reel.views !== undefined ? { views: reel.views } : {}),
        });
      }
    })
    .catch(() => undefined);

  const rows = await mapWithConcurrency(hotels, 5, async (hotel) => {
    let media: HotelMediaApi | null = null;
    let failed = false;
    try {
      media = await getHotelMedia(hotel.id);
    } catch {
      failed = true;
    }
    const video = media?.video ?? null;
    const engagement = video?.id ? counts.get(video.id) : undefined;
    return {
      hotelId: hotel.id,
      hotelName: hotel.name,
      location: hotel.location,
      status: hotel.status,
      video,
      photoCount: media?.photos.length ?? 0,
      ...(failed ? { error: true } : {}),
      ...(engagement ?? {}),
    } satisfies AdminReelRow;
  });

  return rows.sort((a, b) => a.hotelName.localeCompare(b.hotelName));
}
