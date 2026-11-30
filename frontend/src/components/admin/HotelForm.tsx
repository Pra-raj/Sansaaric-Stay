"use client";

import { useEffect, useRef, useState, type DragEvent, type FormEvent } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ChevronDown, ChevronUp, ImagePlus, Trash2, Upload, Video } from "lucide-react";
import Input from "@/components/ui/Input";
import { Button } from "@/components/ui/Button";
import {
  ApiError,
  createAdminHotel,
  createRoom,
  getLocations,
  uploadHotelPhoto,
  uploadHotelVideo,
} from "@/lib/api-client";
import {
  LIMITS,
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

function validateRoom(values: NewRoomValues, price: string): { errors: Record<string, string>; ok: boolean } {
  const errors: Record<string, string> = {};
  const name = values.name.trim();
  if (name.length < 1 || name.length > 100) errors.roomName = "Enter a room name (1–100 characters).";
  const guests = Number(values.maxGuests);
  if (!/^\d+$/.test(values.maxGuests.trim()) || guests < 1 || guests > 20) {
    errors.roomMaxGuests = "Enter max guests between 1 and 20.";
  }
  const units = Number(values.totalUnits);
  if (!/^\d+$/.test(values.totalUnits.trim()) || units < 1 || units > 100) {
    errors.roomTotalUnits = "Enter units between 1 and 100.";
  }
  const priceError = validateNewPrice(price);
  if (priceError) errors.startingPrice = priceError;
  return { errors, ok: Object.keys(errors).length === 0 };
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
  const [room, setRoom] = useState<NewRoomValues>({
    name: "Standard room",
    maxGuests: "2",
    totalUnits: "1",
  });
  const [roomOpen, setRoomOpen] = useState(false);
  const [photos, setPhotos] = useState<NewPhoto[]>([]);
  const [videoFile, setVideoFile] = useState<File | null>(null);
  const [videoPreview, setVideoPreview] = useState<string | null>(null);
  const [videoCaption, setVideoCaption] = useState("");
  const [dragging, setDragging] = useState(false);
  const [errors, setErrors] = useState<HotelFormErrors & Record<string, string>>({});
  const [locations, setLocations] = useState<string[] | null>(null);
  const [saving, setSaving] = useState(false);
  const [serverError, setServerError] = useState("");
  const [progress, setProgress] = useState<ProgressStep[]>([]);
  const [createdHotelId, setCreatedHotelId] = useState<string | null>(null);
  const [failedStep, setFailedStep] = useState<string | null>(null);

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

  const setRoomField =
    (key: keyof NewRoomValues) =>
    (e: { target: { value: string } }) =>
      setRoom((v) => ({ ...v, [key]: e.target.value }));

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

  function updateProgress(index: number, patch: Partial<ProgressStep>) {
    setProgress((prev) => prev.map((step, i) => (i === index ? { ...step, ...patch } : step)));
  }

  async function handleEditSubmit(e: FormEvent) {
    e.preventDefault();
    if (saving) return;
    // Price is room-managed on edit; supply a valid dummy so hotel-field validation runs.
    const result = validateHotelForm({ ...values, startingPrice: "1" });
    setErrors(result.errors);
    if (!result.value) return;
    setSaving(true);
    setServerError("");
    try {
      await onSubmit(result.value);
    } catch (err) {
      setServerError(backendMessage(err));
      setErrors((prev) => ({ ...prev, ...backendFieldErrors(err) }));
    } finally {
      setSaving(false);
    }
  }

  async function handleNewSubmit(e: FormEvent) {
    e.preventDefault();
    if (saving || createdHotelId) return;

    const nextErrors: HotelFormErrors & Record<string, string> = {};
    const base = validateHotelForm({ ...values, startingPrice: "0" });
    Object.assign(nextErrors, base.errors);
    // New hotel: price is required and has stricter range.
    const priceError = validateNewPrice(values.startingPrice);
    if (priceError) nextErrors.startingPrice = priceError;
    const roomValidation = validateRoom(room, values.startingPrice);
    Object.assign(nextErrors, roomValidation.errors);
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
    const hasError = Object.values(nextErrors).some(Boolean);
    if (hasError || !base.value) return;

    const steps: ProgressStep[] = [
      { label: "Saving hotel…", state: "active" },
      { label: "Creating room…", state: "pending" },
      ...photos.map((_, i) => ({
        label: `Uploading photo ${i + 1} of ${photos.length}…`,
        state: "pending" as const,
      })),
      ...(videoFile ? [{ label: "Uploading video…", state: "pending" as const }] : []),
    ];
    setProgress(steps);
    setSaving(true);
    setServerError("");
    setFailedStep(null);

    let hotelId = createdHotelId;
    let stepIndex = 0;
    try {
      if (!hotelId) {
        const created = await createAdminHotel(base.value);
        hotelId = String(created.id);
        setCreatedHotelId(hotelId);
      }
      updateProgress(stepIndex, { state: "done", label: "Hotel saved" });
      stepIndex += 1;

      updateProgress(stepIndex, { state: "active" });
      await createRoom(hotelId, {
        name: room.name.trim(),
        basePrice: Number(values.startingPrice.trim()),
        maxGuests: Number(room.maxGuests.trim()),
        totalUnits: Number(room.totalUnits.trim()),
      });
      updateProgress(stepIndex, { state: "done", label: "Room created" });
      stepIndex += 1;

      for (let i = 0; i < photos.length; i++) {
        updateProgress(stepIndex, { state: "active", detail: "0%" });
        await uploadHotelPhoto(hotelId, photos[i].file, undefined, (percent) => {
          updateProgress(stepIndex, { state: "active", detail: `${percent}%` });
        });
        updateProgress(stepIndex, { state: "done", label: `Photo ${i + 1} of ${photos.length} uploaded`, detail: undefined });
        stepIndex += 1;
      }

      if (videoFile) {
        updateProgress(stepIndex, { state: "active", detail: "0%" });
        await uploadHotelVideo(hotelId, videoFile, {
          caption: videoCaption.trim() || undefined,
          onProgress: (percent) => {
            updateProgress(stepIndex, { state: "active", detail: `${percent}%` });
          },
        });
        updateProgress(stepIndex, { state: "done", label: "Video uploaded", detail: undefined });
        stepIndex += 1;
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
      setServerError(message);
      setSaving(false);
    }
  }

  const err = (key: keyof HotelFormValues | string) =>
    errors[key] ? (
      <p role="alert" className="text-xs text-red-600">
        {errors[key]}
      </p>
    ) : null;

  const locationOptions =
    locations && locations.length > 0
      ? Array.from(
          new Set([
            ...(initial?.location ? [initial.location] : []),
            ...locations,
          ]),
        )
      : [];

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
        {locations === null || locationOptions.length > 0 ? (
          <>
            <label htmlFor="hotel-location" className={labelClass}>
              Location
            </label>
            {locations === null ? (
              <select id="hotel-location" disabled className={`${fieldClass} disabled:opacity-60`}>
                <option>Loading locations…</option>
              </select>
            ) : (
              <select
                id="hotel-location"
                value={values.location}
                onChange={set("location")}
                className={`${fieldClass} ${errors.location ? "border-red-500" : ""}`}
              >
                <option value="">Choose a location</option>
                {locationOptions.map((name) => (
                  <option key={name} value={name}>
                    {name}
                  </option>
                ))}
              </select>
            )}
          </>
        ) : (
          <Input
            id="hotel-location"
            label="Location"
            value={values.location}
            onChange={set("location")}
            maxLength={LIMITS.location}
            placeholder="Pokhara, Nepal"
            error={!!errors.location}
            autoComplete="off"
          />
        )}
        {err("location")}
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
          >
            {PROPERTY_TYPES.map((type) => (
              <option key={type.value} value={type.value}>
                {type.label}
              </option>
            ))}
          </select>
          {err("propertyType")}
        </div>

        <div className="space-y-1">
          {editing ? (
            <div className="flex flex-col gap-1.5">
              <span className={labelClass}>Starting price</span>
              <p className="rounded-lg border border-border bg-bg px-3.5 py-2.5 text-sm text-ink-soft">
                {initial && initial.startingPrice > 0
                  ? `From NPR ${initial.startingPrice.toLocaleString("en-US")}`
                  : "No rooms yet"}
              </p>
              <p className="text-xs text-ink-soft">Managed by rooms below.</p>
            </div>
          ) : (
            <>
              <Input
                id="hotel-price"
                label="Price per night (NPR)"
                type="number"
                inputMode="numeric"
                min={NEW_PRICE_MIN}
                max={NEW_PRICE_MAX}
                step={1}
                value={values.startingPrice}
                onChange={set("startingPrice")}
                error={!!errors.startingPrice}
              />
              {err("startingPrice")}
              <p className="text-xs text-ink-soft">
                Creates the first room. You can add more rooms after saving.
              </p>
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
          >
            <option>Active</option>
            <option>Inactive</option>
          </select>
          {err("status")}
        </div>
      </div>

      {showNewFields && (
        <section className="rounded-lg border border-border/60 bg-bg/40">
          <button
            type="button"
            onClick={() => setRoomOpen((v) => !v)}
            className="flex w-full items-center justify-between gap-3 px-4 py-3 text-left"
            aria-expanded={roomOpen}
          >
            <span className="text-sm font-semibold">Room details</span>
            {roomOpen ? <ChevronUp aria-hidden className="size-4" /> : <ChevronDown aria-hidden className="size-4" />}
          </button>
          {roomOpen && (
            <div className="grid gap-4 border-t border-border/40 px-4 py-4 sm:grid-cols-3">
              <div className="space-y-1 sm:col-span-3">
                <Input
                  id="room-name"
                  label="Room name"
                  value={room.name}
                  onChange={setRoomField("name")}
                  maxLength={100}
                  error={!!errors.roomName}
                />
                {err("roomName")}
              </div>
              <div className="space-y-1">
                <Input
                  id="room-max-guests"
                  label="Max guests"
                  type="number"
                  inputMode="numeric"
                  min={1}
                  max={20}
                  step={1}
                  value={room.maxGuests}
                  onChange={setRoomField("maxGuests")}
                  error={!!errors.roomMaxGuests}
                />
                {err("roomMaxGuests")}
              </div>
              <div className="space-y-1">
                <Input
                  id="room-total-units"
                  label="Number of rooms/units"
                  type="number"
                  inputMode="numeric"
                  min={1}
                  max={100}
                  step={1}
                  value={room.totalUnits}
                  onChange={setRoomField("totalUnits")}
                  error={!!errors.roomTotalUnits}
                />
                {err("roomTotalUnits")}
              </div>
            </div>
          )}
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

      <Button type="submit" disabled={saving || Boolean(createdHotelId && failedStep)} className="disabled:opacity-50">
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
          <p>The hotel was saved. You can finish setup from the edit page.</p>
          <Link
            href={`/admin/hotels/${encodeURIComponent(createdHotelId)}`}
            className="motion-press motion-shimmer inline-flex rounded-full bg-brand-600 px-4 py-2 text-sm font-semibold text-on-brand hover:bg-brand-700"
          >
            Open hotel to finish
          </Link>
        </div>
      )}
    </form>
  );
}