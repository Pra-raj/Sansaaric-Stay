"use client";

// Fire-and-forget behavioural events for the recommendation engine
// (docs/DESIGN-RECOMMENDATIONS.md §6). Beacons must never block or break the
// UI: every failure is swallowed, and navigation-safe via fetch keepalive.
import { API_BASE_URL } from "./api-base";
import { getAccessToken } from "./auth";

const ANON_KEY_STORAGE = "sansaaric-anon-key";
const MAX_QUERY_LENGTH = 120; // server truncates to the same bound

export type EventSurface = "home" | "search" | "similar" | "detail" | "feed";

export type EventContext = {
  source_surface?: EventSurface;
  query?: string;
  list?: string;
  [key: string]: unknown;
};

type HotelAction = "impression" | "view" | "click" | "search" | "save" | "unsave";

function uuid(): string {
  if (typeof crypto.randomUUID === "function") return crypto.randomUUID();
  // RFC4122-shaped fallback for engines without randomUUID; the backend
  // validates ids as UUIDs, so anything else would 400 the whole batch.
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, "0"));
  return `${hex.slice(0, 4).join("")}-${hex.slice(4, 6).join("")}-${hex.slice(6, 8).join("")}-${hex.slice(8, 10).join("")}-${hex.slice(10).join("")}`;
}

/** Stable per-browser id for anonymous tracking (matches server X-Anon-Key). */
function anonKey(): string {
  const existing = localStorage.getItem(ANON_KEY_STORAGE);
  if (existing) return existing;
  const id = uuid();
  localStorage.setItem(ANON_KEY_STORAGE, id);
  return id;
}

/** Surface the user is currently on, from the URL. */
export function surfaceFromLocation(): EventSurface | undefined {
  if (typeof window === "undefined") return undefined;
  const path = window.location.pathname;
  if (path.startsWith("/hotels/")) return "detail";
  if (path.startsWith("/search")) return "search";
  if (path.startsWith("/hotels")) return undefined;
  return "home";
}

export function postEvent(
  action: HotelAction,
  itemId: string | number,
  context: EventContext = {},
): void {
  if (typeof window === "undefined") return;
  const { query, ...rest } = context;
  const trimmed =
    typeof query === "string" && query.length > MAX_QUERY_LENGTH
      ? query.slice(0, MAX_QUERY_LENGTH)
      : query;

  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    "X-Anon-Key": anonKey(),
  };
  const token = getAccessToken();
  if (token) headers.Authorization = `Bearer ${token}`;

  const body = JSON.stringify({
    events: [
      {
        id: uuid(),
        item_type: "hotel",
        item_id: String(itemId),
        action,
        context: { ...rest, ...(trimmed !== undefined ? { query: trimmed } : {}) },
        ts: new Date().toISOString(),
      },
    ],
  });
  void send(`${API_BASE_URL}/events`, body, headers);
}

/** POST the batch; if the stored access token has expired (DRF rejects
 * invalid credentials outright), retry once anonymously — an expired token
 * must not silently drop every event from a returning visitor. */
async function send(
  url: string,
  body: string,
  headers: Record<string, string>,
): Promise<void> {
  try {
    const response = await fetch(url, {
      method: "POST",
      body,
      headers,
      keepalive: true,
    });
    if (response.status === 401 && "Authorization" in headers) {
      const anonymous = { ...headers };
      delete anonymous.Authorization;
      await fetch(url, { method: "POST", body, headers: anonymous, keepalive: true });
    }
  } catch {
    // Tracking must never surface an error to the user.
  }
}
