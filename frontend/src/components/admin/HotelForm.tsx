"use client";

import { useEffect, useRef, useState, type DragEvent, type FormEvent } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ImagePlus, Trash2, Upload, Video } from "lucide-react";
import Input from "@/components/ui/Input";
import { Button } from "@/components/ui/Button";
import {
  ApiError,
  createAdminHotel,
  createRoom,
  ensureLocation,
  getLocations,
  ROOM_NAME_SUGGESTIONS,
  uploadHotelPhoto,
  uploadHotelVideo,
} from "@/lib/api-client";
import {
  LIMITS,
  cleanText,
  validateHotelForm,
  type HotelFormErrors,
  type HotelFormValues,
} from "@/lib/admin-security";
import { PHOTO_ACCEPT, VIDEO_ACCEPT, validatePhotoFile, validateVideoFile } from "@/lib/media-utils";
import { normalizePropertyType, PROPERTY_TYPES } from "@/types";
import type { AdminHotel, AdminHotelInput } from "@/types";

interface HotelFormProps {
  initial?: AdminHotel;
  submitLabel: string;
  onSubmit: (value: AdminHotelInput) => Promise<void>;
}

interface NewRoomValues {
  name: string;
  price: string;
  maxGuests: string;
  totalUnits: string;
}

interface NewPhoto {
  key: string;
  file: File;
  previewUrl: string;
}

interface ProgressStep {
  label: string;
  state: "pending" | "active" | "done" | "error";
  detail?: string;
}

const fieldClass =
  "w-full rounded-lg border border-border bg-surface px-3.5 py-2.5 text-sm text-ink outline-none focus:border-brand-500";
const labelClass = "text-xs font-semibold uppercase tracking-wide text-ink-soft";
const SAVE_ERROR = "Couldn't save the hotel. Check the details and try again.";
const NEW_PRICE_MIN = 250;
const NEW_PRICE_MAX = 100000;
const MAX_ROOM_TYPES = 10;
const LOCATION_PATTERN = /^[\p{L}\p{N} ,.\-]+$/u;

function firstMessage(value: unknown): string | null {
  if (typeof value === "string") return value.trim() || null;
  if (Array.isArray(value)) {
    for (const item of value) {
      const message = firstMessage(item);
      if (message) return message;
    }
  }
  return null;
}

function backendMessage(err: unknown): string {
  if (err instanceof ApiError) {
    if (err.body && typeof err.body === "object") {
      const record = err.body as Record<string, unknown>;
      for (const key of ["detail", "error", "message"]) {
        const message = firstMessage(record[key]);
        if (message) return message;
      }
      for (const value of Object.values(record)) {
        const message = firstMessage(value);
        if (message) return message;
      }
    }
    return err.message || SAVE_ERROR;
  }
  return err instanceof Error && err.message.trim() ? err.message : SAVE_ERROR;
}

function backendFieldErrors(err: unknown): HotelFormErrors {
  if (!(err instanceof ApiError) || !err.body || typeof err.body !== "object") {
    return {};
  }
  const record = err.body as Record<string, unknown>;
  const fields: HotelFormErrors = {};
  for (const key of ["location", "name", "propertyType"] as const) {
    const message = firstMessage(record[key]);
    if (message) fields[key] = message;
  }
  return fields;
}

function validateLocation(raw: string): string | null {
  const value = cleanText(raw);
  if (value.length < 2 || value.length > 120) {
    return "Enter a location between 2 and 120 characters.";
  }
  if (!LOCATION_PATTERN.test(value)) {
    return "Use letters, numbers, spaces, commas, dots and hyphens only.";
  }
  return null;
}

function validateNewPrice(value: string): string | null {
  const trimmed = value.trim();
  if (!trimmed) return "Enter a price per night.";
  if (!/^\d+$/.test(trimmed)) return "Enter a whole number.";
  const num = Number(trimmed);
  if (num < NEW_PRICE_MIN || num > NEW_PRICE_MAX) {
    return `Enter a price between NPR ${NEW_PRICE_MIN.toLocaleString()} and NPR ${NEW_PRICE_MAX.toLocaleString()}.`;
  }
  return null;
}

function validateRoomTypes(rooms: NewRoomValues[]): Record<string, string> {
  const errors: Record<string, string> = {};
  const names = new Set<string>();
  rooms.forEach((room, index) => {
    const name = room.name.trim();
    if (name.length < 1 || name.length > 100) {
      errors[`roomName-${index}`] = "Enter a room name (1–100 characters).";
    } else {
      const key = name.toLowerCase();
      if (names.has(key)) {
        errors[`roomName-${index}`] = "This room name is already used in this hotel.";
      }
      names.add(key);
    }
    const priceError = validateNewPrice(room.price);
    if (priceError) errors[`roomPrice-${index}`] = priceError;
    const guests = Number(room.maxGuests);
    if (!/^\d+$/.test(room.maxGuests.trim()) || guests < 1 || guests > 20) {
      errors[`roomGuests-${index}`] = "Enter max guests between 1 and 20.";
    }
    const units = Number(room.totalUnits);
    if (!/^\d+$/.test(room.totalUnits.trim()) || units < 1 || units > 100) {
      errors[`roomUnits-${index}`] = "Enter units between 1 and 100.";
    }
  });
  return errors;
}

export function HotelForm({ initial, submitLabel, onSubmit }: HotelFormProps) {
  const router = useRouter();
  const editing = Boolean(initial);
  const [values, setValues] = useState<HotelFormValues>({
    name: initial?.name ?? "",
    location: initial?.location ?? "",
    propertyType: normalizePropertyType(initial?.propertyType ?? "homestay"),
    startingPrice: initial ? String(initial.startingPrice) : "",
    description: initial?.description ?? "",
    amenities: initial?.amenities.join(", ") ?? "",
    status: initial?.status ?? "Active",
  });

  useEffect(() => {
    if (!initial) return;
    setValues((v) => ({ ...v, startingPrice: String(initial.startingPrice) }));
  }, [initial?.startingPrice, initial]);

  const [rooms, setRooms] = useState<NewRoomValues[]>([
    { name: "Standard", price: "", maxGuests: "2", totalUnits: "1" },
  ]);
  const [photos, setPhotos] = useState<NewPhoto[]>([]);
  const [videoFile, setVideoFile] = useState<File | null>(null);
  const [videoPreview, setVideoPreview] = useState<string | null>(null);
  const [videoCaption, setVideoCaption] = useState("");
  const [dragging, setDragging] = useState(false);
  const [errors, setErrors] = useState<HotelFormErrors & Record<string, string>>({});
  const [locations, setLocations] = useState<string[] | null>(null);
  const [region, setRegion] = useState("");
  const [saving, setSaving] = useState(false);
  const [serverError, setServerError] = useState("");
  const [progress, setProgress] = useState<ProgressStep[]>([]);
  const [createdHotelId, setCreatedHotelId] = useState<string | null>(null);
  const [failedStep, setFailedStep] = useState<string | null>(null);
  const [failedIndex, setFailedIndex] = useState<number | null>(null);

  const photoInputRef = useRef<HTMLInputElement>(null);
  const videoInputRef = useRef<HTMLInputElement>(null);
  const photosRef = useRef<NewPhoto[]>([]);

  useEffect(() => {
    photosRef.current = photos;
  }, [photos]);

  useEffect(() => {
    return () => {
      for (const photo of photosRef.current) URL.revokeObjectURL(photo.previewUrl);
    };
  }, []);

  useEffect(() => {
    if (!videoFile) {
      setVideoPreview(null);
      return;
    }
    const url = URL.createObjectURL(videoFile);
    setVideoPreview(url);
    return () => URL.revokeObjectURL(url);
  }, [videoFile]);

  useEffect(() => {
    let alive = true;
    getLocations()
      .then((names) => {
        if (alive) setLocations(names);
      })
      .catch(() => {
        if (alive) setLocations([]);
      });
    return () => {
      alive = false;
    };
  }, []);

  const set =
    (key: keyof HotelFormValues) =>
    (e: { target: { value: string } }) =>
      setValues((v) => ({ ...v, [key]: e.target.value }));

  function setRoomField(index: number, key: keyof NewRoomValues, value: string) {
    setRooms((current) =>
      current.map((room, i) => (i === index ? { ...room, [key]: value } : room)),
    );
  }

  function addRoom(name = "") {
    if (rooms.length >= MAX_ROOM_TYPES) return;
    setRooms((current) => [
      ...current,
      { name, price: "", maxGuests: "2", totalUnits: "1" },
    ]);
  }

  function removeRoom(index: number) {
    if (rooms.length <= 1) return;
    setRooms((current) => current.filter((_, i) => i !== index));
  }

  function addPhotos(fileList: FileList | null) {
    if (!fileList || fileList.length === 0) return;
    const problems: string[] = [];
    const accepted: NewPhoto[] = [];
    for (const file of Array.from(fileList)) {
      const problem = validatePhotoFile(file);
      if (problem) {
        problems.push(problem);
        continue;
      }
      accepted.push({
        key: `${Date.now()}-${file.name}-${Math.random().toString(36).slice(2, 8)}`,
        file,
        previewUrl: URL.createObjectURL(file),
      });
    }
    if (problems.length > 0) {
      setErrors((prev) => ({ ...prev, photos: problems.join(" ") }));
    } else {
      setErrors((prev) => ({ ...prev, photos: "" }));
    }
    if (accepted.length > 0) setPhotos((prev) => [...prev, ...accepted]);
  }

  function removePhoto(key: string) {
    setPhotos((prev) => {
      const target = prev.find((p) => p.key === key);
      if (target) URL.revokeObjectURL(target.previewUrl);
      return prev.filter((p) => p.key !== key);
    });
  }

  function pickVideo(fileList: FileList | null) {
    const file = fileList?.[0];
    if (!file) return;
    const problem = validateVideoFile(file);
    if (problem) {
      setErrors((prev) => ({ ...prev, video: problem }));
      return;
    }
    setErrors((prev) => ({ ...prev, video: "" }));
    setVideoFile(file);
  }

  function buildSteps(): ProgressStep[] {
    return [
      { label: "Saving hotel…", state: "pending" },
      ...rooms.map((room, i) => ({
        label: `Creating room ${i + 1} of ${rooms.length}…`,
        state: "pending" as const,
      })),
      ...photos.map((_, i) => ({
        label: `Uploading photo ${i + 1} of ${photos.length}…`,
        state: "pending" as const,
      })),
      ...(videoFile ? [{ label: "Uploading video…", state: "pending" as const }] : []),
    ];
  }

  function updateProgress(index: number, patch: Partial<ProgressStep>) {
    setProgress((prev) => prev.map((step, i) => (i === index ? { ...step, ...patch } : step)));
  }

  /** Runs setup from `startIndex`; steps before it are already complete. */
  async function runSetup(hotelId: string, startIndex: number) {
    const steps = buildSteps();
    setProgress(
      steps.map((step, i) =>
        i < startIndex
          ? { ...step, state: "done" }
          : i === startIndex
            ? { ...step, state: "active" as const }
            : step,
      ),
    );
    setSaving(true);
    setServerError("");
    setFailedStep(null);
    setFailedIndex(null);

    let stepIndex = startIndex;
    try {
      // Re-running a failed step must not repeat earlier rooms or photos.
      for (let i = 0; i < rooms.length; i++) {
        const step = i + 1;
        if (step < startIndex) continue;
        stepIndex = step;
        const room = rooms[i];
        updateProgress(step, { state: "active" });
        await createRoom(hotelId, {
          name: room.name.trim(),
          basePrice: Number(room.price.trim()),
          maxGuests: Number(room.maxGuests.trim()),
          totalUnits: Number(room.totalUnits.trim()),
        });
        updateProgress(step, {
          state: "done",
          label: `Room ${i + 1} of ${rooms.length} created`,
        });
      }

      let photoStep = rooms.length + 1;
      for (let i = 0; i < photos.length; i++, photoStep++) {
        if (photoStep < startIndex) continue;
        stepIndex = photoStep;
        updateProgress(photoStep, { state: "active", detail: "0%" });
        await uploadHotelPhoto(hotelId, photos[i].file, undefined, (percent) => {
          updateProgress(photoStep, { state: "active", detail: `${percent}%` });
        });
        updateProgress(photoStep, {
          state: "done",
          label: `Photo ${i + 1} of ${photos.length} uploaded`,
          detail: undefined,
        });
      }

      const videoStep = rooms.length + 1 + photos.length;
      if (videoFile && videoStep >= startIndex) {
        stepIndex = videoStep;
        updateProgress(videoStep, { state: "active", detail: "0%" });
        await uploadHotelVideo(hotelId, videoFile, {
          caption: videoCaption.trim() || undefined,
          onProgress: (percent) => {
            updateProgress(videoStep, { state: "active", detail: `${percent}%` });
          },
        });
        updateProgress(videoStep, {
          state: "done",
          label: "Video uploaded",
          detail: undefined,
        });
      }

      try {
        sessionStorage.setItem("hotel-created-note", hotelId);
      } catch {
        // ignore
      }
      router.push(`/admin/hotels/${encodeURIComponent(hotelId)}`);
    } catch (err) {
      const message = backendMessage(err);
      updateProgress(stepIndex, { state: "error", detail: message });
      setFailedStep(steps[stepIndex]?.label ?? "Step failed");
      setFailedIndex(stepIndex);
      setServerError(message);
      setSaving(false);
    }
  }

  async function handleEditSubmit(e: FormEvent) {
    e.preventDefault();
    if (saving) return;
    // Price is room-managed on edit; supply a valid dummy so hotel-field validation runs.
    // The shared validator caps locations at 100; this form allows up to 120.
    const result = validateHotelForm({
      ...values,
      startingPrice: "1",
      location: values.location.slice(0, LIMITS.location),
    });
    const locationError = validateLocation(values.location);
    const nextErrors = { ...result.errors };
    delete nextErrors.startingPrice;
    if (locationError) nextErrors.location = locationError;
    setErrors(nextErrors);
    if (!result.value || locationError) return;

    setSaving(true);
    setServerError("");
    let locationStep = true;
    try {
      const ensured = await ensureLocation(result.value.location, region);
      locationStep = false;
      setValues((v) => ({ ...v, location: ensured }));
      await onSubmit({ ...result.value, location: ensured });
    } catch (err) {
      setServerError(backendMessage(err));
      setErrors((prev) => ({
        ...prev,
        ...backendFieldErrors(err),
        ...(locationStep ? { location: backendMessage(err) } : {}),
      }));
    } finally {
      setSaving(false);
    }
  }

  async function handleNewSubmit(e: FormEvent) {
    e.preventDefault();
    if (saving || createdHotelId) return;

    const nextErrors: HotelFormErrors & Record<string, string> = {};
    // The shared validator caps locations at 100; this form allows 120.
    const base = validateHotelForm({
      ...values,
      startingPrice: "0",
      location: values.location.slice(0, LIMITS.location),
    });
    Object.assign(nextErrors, base.errors);
    delete nextErrors.startingPrice;
    delete nextErrors.location;
    const locationError = validateLocation(values.location);
    if (locationError) nextErrors.location = locationError;
    Object.assign(nextErrors, validateRoomTypes(rooms));
    if (videoFile) {
      const videoProblem = validateVideoFile(videoFile);
      if (videoProblem) nextErrors.video = videoProblem;
    }
    for (const photo of photos) {
      const photoProblem = validatePhotoFile(photo.file);
      if (photoProblem) {
        nextErrors.photos = photoProblem;
        break;
      }
    }
    setErrors(nextErrors);
    if (Object.values(nextErrors).some(Boolean) || !base.value) return;

    setProgress(buildSteps());
    setSaving(true);
    setServerError("");
    setFailedStep(null);
    setFailedIndex(null);

    let hotelId: string | null = null;
    let locationStep = true;
    try {
      const ensured = await ensureLocation(base.value.location, region);
      locationStep = false;
      const created = await createAdminHotel({ ...base.value, location: ensured });
      hotelId = String(created.id);
      setCreatedHotelId(hotelId);
    } catch (err) {
      const message = backendMessage(err);
      setSaving(false);
      setServerError(message);
      if (locationStep) {
        setErrors((prev) => ({ ...prev, location: message }));
      } else {
        setProgress([{ label: "Saving hotel…", state: "error", detail: message }]);
        setFailedStep("Saving hotel");
        setFailedIndex(0);
      }
      return;
    }

    await runSetup(hotelId, 1);
  }

  function retryFailedStep() {
    if (!createdHotelId || failedIndex === null || saving) return;
    void runSetup(createdHotelId, failedIndex);
  }

  const err = (key: keyof HotelFormValues | string) =>
    errors[key] ? (
      <p role="alert" className="text-xs text-red-600">
        {errors[key]}
      </p>
    ) : null;

  const cleanLocation = cleanText(values.location);
  const locationExists =
    locations !== null &&
    locations.some((name) => name.trim().toLowerCase() === cleanLocation.toLowerCase());
  const showNewFields = !editing;

  return (
    <form onSubmit={editing ? handleEditSubmit : handleNewSubmit} noValidate className="max-w-2xl space-y-5">
      <div className="space-y-1">
        <Input
          id="hotel-name"
          label="Name"
          value={values.name}
          onChange={set("name")}
          maxLength={LIMITS.hotelName}
          error={!!errors.name}
          autoComplete="off"
        />
        {err("name")}
      </div>

      <div className="space-y-1">
        <Input
          id="hotel-location"
          label="Location"
          list="hotel-location-suggestions"
          value={values.location}
          onChange={set("location")}
          maxLength={120}
          placeholder="e.g. Pokhara"
          error={!!errors.location}
          autoComplete="off"
          disabled={saving}
        />
        <datalist id="hotel-location-suggestions">
          {(locations ?? []).map((name) => (
            <option key={name} value={name} />
          ))}
        </datalist>
        {err("location")}
        {cleanLocation.length >= 2 && locations !== null && !locationExists && (
          <p className="text-xs text-ink-soft">New location, it will be added.</p>
        )}
        {cleanLocation.length >= 2 && locations !== null && !locationExists && (
          <div className="space-y-1 pt-1">
            <Input
              id="hotel-region"
              label="Region / province (optional)"
              value={region}
              onChange={(e) => setRegion(e.target.value)}
              maxLength={120}
              placeholder="e.g. Gandaki"
              disabled={saving}
            />
          </div>
        )}
      </div>

      <div className="grid gap-5 sm:grid-cols-3">
        <div className="flex flex-col gap-1.5">
          <label htmlFor="hotel-type" className={labelClass}>
            Property type
          </label>
          <select
            id="hotel-type"
            value={values.propertyType}
            onChange={set("propertyType")}
            className={`${fieldClass} ${errors.propertyType ? "border-red-500" : ""}`}
            disabled={saving}
          >
            {PROPERTY_TYPES.map((type) => (
              <option key={type.value} value={type.value}>
                {type.label}
              </option>
            ))}
          </select>
          {err("propertyType")}
        </div>

        <div className="flex flex-col gap-1.5">
          {editing && (
            <>
              <span className={labelClass}>Starting price</span>
              <p className="rounded-lg border border-border bg-bg px-3.5 py-2.5 text-sm text-ink-soft">
                {initial && initial.startingPrice > 0
                  ? `From NPR ${initial.startingPrice.toLocaleString("en-US")}`
                  : "No rooms yet"}
              </p>
              <p className="text-xs text-ink-soft">Managed by rooms below.</p>
            </>
          )}
        </div>

        <div className="flex flex-col gap-1.5">
          <label htmlFor="hotel-status" className={labelClass}>
            Status
          </label>
          <select
            id="hotel-status"
            value={values.status}
            onChange={set("status")}
            className={fieldClass}
            disabled={saving}
          >
            <option>Active</option>
            <option>Inactive</option>
          </select>
          {err("status")}
        </div>
      </div>

      {showNewFields && (
        <section className="space-y-4 rounded-lg border border-border/60 bg-bg/40 p-4">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <h3 className="text-sm font-semibold">Room types</h3>
              <p className="text-xs text-ink-soft">
                Add up to {MAX_ROOM_TYPES} room types. Prices are per night in NPR.
              </p>
            </div>
            <div className="flex flex-wrap gap-2">
              {["Deluxe", "Super Deluxe"].map((name) => (
                <button
                  key={name}
                  type="button"
                  onClick={() => addRoom(name)}
                  disabled={saving || rooms.length >= MAX_ROOM_TYPES}
                  className="rounded-full border border-brand-500 px-3 py-1 text-xs font-semibold text-brand-600 hover:bg-brand-50 disabled:opacity-50 dark:hover:bg-brand-500/10"
                >
                  Add {name}
                </button>
              ))}
            </div>
          </div>

          <datalist id="room-type-suggestions">
            {ROOM_NAME_SUGGESTIONS.map((name) => (
              <option key={name} value={name} />
            ))}
          </datalist>

          <div className="space-y-4">
            {rooms.map((room, index) => (
              <div
                key={index}
                className="grid gap-3 rounded-lg border border-border/40 bg-surface p-3 sm:grid-cols-4"
              >
                <div className="space-y-1">
                  <Input
                    id={`room-name-${index}`}
                    label="Name"
                    list="room-type-suggestions"
                    value={room.name}
                    onChange={(e) => setRoomField(index, "name", e.target.value)}
                    maxLength={100}
                    error={!!errors[`roomName-${index}`]}
                    disabled={saving}
                  />
                  {err(`roomName-${index}`)}
                </div>
                <div className="space-y-1">
                  <Input
                    id={`room-price-${index}`}
                    label="Price / night (NPR)"
                    type="number"
                    inputMode="numeric"
                    min={NEW_PRICE_MIN}
                    max={NEW_PRICE_MAX}
                    step={1}
                    value={room.price}
                    onChange={(e) => setRoomField(index, "price", e.target.value)}
                    error={!!errors[`roomPrice-${index}`]}
                    disabled={saving}
                  />
                  {err(`roomPrice-${index}`)}
                </div>
                <div className="space-y-1">
                  <Input
                    id={`room-guests-${index}`}
                    label="Max guests"
                    type="number"
                    inputMode="numeric"
                    min={1}
                    max={20}
                    step={1}
                    value={room.maxGuests}
                    onChange={(e) => setRoomField(index, "maxGuests", e.target.value)}
                    error={!!errors[`roomGuests-${index}`]}
                    disabled={saving}
                  />
                  {err(`roomGuests-${index}`)}
                </div>
                <div className="space-y-1">
                  <Input
                    id={`room-units-${index}`}
                    label="Number of rooms of this type"
                    type="number"
                    inputMode="numeric"
                    min={1}
                    max={100}
                    step={1}
                    value={room.totalUnits}
                    onChange={(e) => setRoomField(index, "totalUnits", e.target.value)}
                    error={!!errors[`roomUnits-${index}`]}
                    disabled={saving}
                  />
                  {err(`roomUnits-${index}`)}
                  <button
                    type="button"
                    onClick={() => removeRoom(index)}
                    disabled={saving || rooms.length <= 1}
                    className="pt-1 text-xs font-semibold text-ink-soft hover:text-red-600 disabled:opacity-40"
                  >
                    Remove
                  </button>
                </div>
              </div>
            ))}
          </div>

          <button
            type="button"
            onClick={() => addRoom()}
            disabled={saving || rooms.length >= MAX_ROOM_TYPES}
            className="rounded-full border border-brand-500 px-3.5 py-1.5 text-xs font-semibold text-brand-600 hover:bg-brand-50 disabled:opacity-50 dark:hover:bg-brand-500/10"
          >
            Add room type
          </button>
        </section>
      )}

      <div className="flex flex-col gap-1.5">
        <label htmlFor="hotel-description" className={labelClass}>
          Description
        </label>
        <textarea
          id="hotel-description"
          rows={5}
          value={values.description}
          onChange={set("description")}
          maxLength={LIMITS.description}
          className={fieldClass}
          disabled={saving}
        />
        {err("description")}
      </div>

      <div className="space-y-1">
        <Input
          id="hotel-amenities"
          label="Amenities (comma separated)"
          value={values.amenities}
          onChange={set("amenities")}
          placeholder="Wi-Fi, Breakfast, Parking"
          error={!!errors.amenities}
          disabled={saving}
        />
        {err("amenities")}
      </div>

      {showNewFields && (
        <>
          <section className="space-y-3 rounded-lg border border-border/60 bg-bg/40 p-4">
            <div>
              <h3 className="text-sm font-semibold">Photos</h3>
              <p className="text-xs text-ink-soft">JPG, PNG or WebP up to 8 MB each.</p>
            </div>
            <label
              htmlFor="new-hotel-photos"
              onDragOver={(e) => { e.preventDefault(); setDragging(true); }}
              onDragLeave={() => setDragging(false)}
              onDrop={(e: DragEvent<HTMLLabelElement>) => { e.preventDefault(); setDragging(false); addPhotos(e.dataTransfer.files); }}
              className={`flex min-h-[120px] cursor-pointer flex-col items-center justify-center gap-1 rounded-lg border-2 border-dashed px-4 py-6 text-center transition-colors ${
                dragging ? "border-brand-500 bg-brand-50 dark:bg-brand-500/10" : "border-border hover:border-ink-soft"
              }`}
            >
              <Upload aria-hidden className="size-5 text-brand-600" />
              <span className="text-sm font-semibold">Drop photos here, or choose files</span>
              <span className="text-xs text-ink-soft">You can add several at once.</span>
              <input
                ref={photoInputRef}
                id="new-hotel-photos"
                type="file"
                accept={PHOTO_ACCEPT}
                multiple
                disabled={saving}
                onChange={(e) => { addPhotos(e.target.files); e.target.value = ""; }}
                className="sr-only"
              />
            </label>
            <button
              type="button"
              onClick={() => photoInputRef.current?.click()}
              disabled={saving}
              className="rounded-full border border-brand-500 px-3.5 py-1.5 text-xs font-semibold text-brand-600 hover:bg-brand-50 disabled:opacity-50 dark:hover:bg-brand-500/10"
            >
              Choose photos
            </button>
            {err("photos")}
            {photos.length > 0 && (
              <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3">
                {photos.map((photo, index) => (
                  <li key={photo.key} className="overflow-hidden rounded-lg border border-border/60 bg-surface">
                    <div className="relative aspect-video bg-overlay/5">
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img src={photo.previewUrl} alt={`Photo ${index + 1}`} className="h-full w-full object-cover" />
                      {index === 0 && (
                        <span className="absolute left-2 top-2 rounded-full bg-brand-600 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-on-brand">
                          Cover
                        </span>
                      )}
                    </div>
                    <div className="flex items-center justify-between gap-2 p-1.5">
                      <span className="min-w-0 truncate text-[11px] text-ink-soft">{photo.file.name}</span>
                      <button
                        type="button"
                        onClick={() => removePhoto(photo.key)}
                        disabled={saving}
                        aria-label={`Remove photo ${index + 1}`}
                        className="rounded p-1.5 text-ink-soft hover:bg-bg hover:text-red-600 disabled:opacity-30"
                      >
                        <Trash2 aria-hidden className="size-4" />
                      </button>
                    </div>
                  </li>
                ))}
              </ul>
            )}
            <p className="flex items-center gap-1.5 text-xs text-ink-soft">
              <ImagePlus aria-hidden className="size-3.5" />
              The first photo is used as the cover.
            </p>
          </section>

          <section className="space-y-3 rounded-lg border border-border/60 bg-bg/40 p-4">
            <div>
              <h3 className="text-sm font-semibold">Video</h3>
              <p className="text-xs text-ink-soft">Optional MP4 or WebM up to 100 MB.</p>
            </div>
            {!videoFile ? (
              <>
                <label
                  htmlFor="new-hotel-video"
                  className="flex min-h-[100px] cursor-pointer flex-col items-center justify-center gap-1 rounded-lg border-2 border-dashed border-border px-4 py-6 text-center transition-colors hover:border-ink-soft"
                >
                  <Video aria-hidden className="size-5 text-brand-600" />
                  <span className="text-sm font-semibold">Add a short video</span>
                  <span className="text-xs text-ink-soft">MP4 or WebM up to 100 MB.</span>
                  <input
                    ref={videoInputRef}
                    id="new-hotel-video"
                    type="file"
                    accept={VIDEO_ACCEPT}
                    disabled={saving}
                    onChange={(e) => { pickVideo(e.target.files); e.target.value = ""; }}
                    className="sr-only"
                  />
                </label>
                <button
                  type="button"
                  onClick={() => videoInputRef.current?.click()}
                  disabled={saving}
                  className="rounded-full border border-brand-500 px-3.5 py-1.5 text-xs font-semibold text-brand-600 hover:bg-brand-50 disabled:opacity-50 dark:hover:bg-brand-500/10"
                >
                  Choose video
                </button>
              </>
            ) : (
              <div className="space-y-3">
                {videoPreview && (
                  <video src={videoPreview} controls playsInline className="aspect-video w-full max-w-md rounded-lg bg-overlay" />
                )}
                <p className="min-w-0 break-words text-sm">
                  <span className="font-semibold">Selected video:</span> {videoFile.name}
                </p>
                <div>
                  <label htmlFor="new-hotel-video-caption" className="mb-1 block text-xs font-semibold">
                    Caption (optional)
                  </label>
                  <textarea
                    id="new-hotel-video-caption"
                    rows={3}
                    maxLength={500}
                    value={videoCaption}
                    onChange={(e) => setVideoCaption(e.target.value)}
                    disabled={saving}
                    placeholder="Say something about this stay…"
                    className="w-full rounded-lg border border-border bg-surface px-3 py-2 text-sm outline-none focus:border-brand-500 disabled:opacity-60"
                  />
                  <p className="mt-1 text-right text-[11px] tabular-nums text-ink-soft">{videoCaption.length}/500</p>
                </div>
                <button
                  type="button"
                  onClick={() => { setVideoFile(null); setVideoCaption(""); }}
                  disabled={saving}
                  className="rounded-full px-3 py-1.5 text-xs font-semibold text-ink-soft hover:bg-surface hover:text-red-600 disabled:opacity-50"
                >
                  Remove video
                </button>
              </div>
            )}
            {err("video")}
          </section>
        </>
      )}

      {serverError && !failedStep && (
        <p role="alert" className="text-sm text-red-600">
          {serverError}
        </p>
      )}

      <Button
        type="submit"
        disabled={saving || Boolean(createdHotelId)}
        className="disabled:opacity-50"
      >
        {saving ? "Saving…" : submitLabel}
      </Button>

      {progress.length > 0 && (
        <div className="space-y-2 rounded-lg border border-border/60 bg-bg/40 p-4" aria-live="polite">
          <p className="text-xs font-semibold uppercase tracking-wide text-ink-soft">Progress</p>
          <ul className="space-y-1.5 text-sm">
            {progress.map((step, i) => (
              <li key={`${step.label}-${i}`} className={step.state === "error" ? "text-red-600" : step.state === "done" ? "text-emerald-700 dark:text-emerald-400" : "text-ink-soft"}>
                <span className="font-medium">
                  {step.state === "active" ? "• " : step.state === "done" ? "✓ " : step.state === "error" ? "✕ " : "○ "}
                </span>
                {step.label}
                {step.detail ? <span className="block pl-4 text-xs">{step.detail}</span> : null}
              </li>
            ))}
          </ul>
        </div>
      )}

      {failedStep && createdHotelId && (
        <div className="space-y-3 rounded-lg border border-red-200 bg-red-50 p-4 text-sm text-red-700 dark:border-red-900/40 dark:bg-red-950/20 dark:text-red-300">
          <p role="alert">
            <span className="font-semibold">{failedStep}</span> failed. {serverError}
          </p>
          <div className="flex flex-wrap gap-3">
            <button
              type="button"
              onClick={retryFailedStep}
              disabled={saving}
              className="rounded-full bg-brand-600 px-4 py-2 text-sm font-semibold text-on-brand hover:bg-brand-700 disabled:opacity-50"
            >
              Retry this step
            </button>
            <Link
              href={`/admin/hotels/${encodeURIComponent(createdHotelId)}`}
              className="motion-press motion-shimmer inline-flex rounded-full border border-brand-500 px-4 py-2 text-sm font-semibold text-brand-600 hover:bg-brand-50 dark:hover:bg-brand-500/10"
            >
              Open hotel to finish
            </Link>
          </div>
        </div>
      )}
    </form>
  );
}
