"use client";

import { useCallback, useEffect, useState, type FormEvent } from "react";
import { Pencil, Plus, Trash2 } from "lucide-react";
import { Skeleton } from "@/components/ui/Skeleton";
import {
  ApiError,
  createRoom,
  deleteRoom,
  getHotelRooms,
  ROOM_NAME_SUGGESTIONS,
  updateRoom,
  type Room,
} from "@/lib/api-client";

interface HotelRoomsPanelProps {
  hotelId: string;
  onRoomsChanged?: () => void;
}

interface RoomFormValues {
  name: string;
  basePrice: string;
  maxGuests: string;
  totalUnits: string;
}

type RoomFormErrors = Partial<Record<keyof RoomFormValues, string>>;

const EMPTY_FORM: RoomFormValues = {
  name: "",
  basePrice: "",
  maxGuests: "2",
  totalUnits: "1",
};

function validateRoomForm(values: RoomFormValues): { errors: RoomFormErrors; valid: boolean } {
  const errors: RoomFormErrors = {};
  const name = values.name.trim();
  if (name.length < 1 || name.length > 100) errors.name = "Enter a room name (1–100 characters).";
  if (!/^\d+$/.test(values.basePrice.trim())) errors.basePrice = "Enter a whole number.";
  else {
    const price = Number(values.basePrice);
    if (price < 250 || price > 100000) errors.basePrice = "Enter a price between NPR 250 and NPR 100,000.";
  }
  if (!/^\d+$/.test(values.maxGuests.trim())) errors.maxGuests = "Enter a whole number.";
  else {
    const guests = Number(values.maxGuests);
    if (guests < 1 || guests > 20) errors.maxGuests = "Enter max guests between 1 and 20.";
  }
  if (!/^\d+$/.test(values.totalUnits.trim())) errors.totalUnits = "Enter a whole number.";
  else {
    const units = Number(values.totalUnits);
    if (units < 1 || units > 100) errors.totalUnits = "Enter units between 1 and 100.";
  }
  return { errors, valid: Object.keys(errors).length === 0 };
}

function duplicateNameError(
  name: string,
  rooms: Room[],
  excludeId?: string,
): string | null {
  const key = name.trim().toLowerCase();
  return rooms.some(
    (room) => room.id !== excludeId && room.name.trim().toLowerCase() === key,
  )
    ? "A room with this name already exists."
    : null;
}

function backendMessage(err: unknown): string {
  if (err instanceof ApiError) {
    const body = err.body;
    if (body && typeof body === "object") {
      const record = body as Record<string, unknown>;
      for (const key of ["detail", "error", "message"]) {
        const value = record[key];
        if (typeof value === "string" && value.trim()) return value;
      }
    }
    return err.message || "Something went wrong.";
  }
  return err instanceof Error && err.message ? err.message : "Something went wrong.";
}

function formFromRoom(room: Room): RoomFormValues {
  return {
    name: room.name,
    basePrice: String(room.basePrice),
    maxGuests: String(room.maxGuests),
    totalUnits: String(room.totalUnits),
  };
}

function FieldError({ message }: { message?: string }) {
  if (!message) return null;
  return <p role="alert" className="mt-1 text-xs text-red-600">{message}</p>;
}

export function HotelRoomsPanel({ hotelId, onRoomsChanged }: HotelRoomsPanelProps) {
  const [rooms, setRooms] = useState<Room[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [notice, setNotice] = useState("");
  const [actionError, setActionError] = useState("");

  const [addForm, setAddForm] = useState<RoomFormValues>(EMPTY_FORM);
  const [addErrors, setAddErrors] = useState<RoomFormErrors>({});
  const [adding, setAdding] = useState(false);

  const [editingId, setEditingId] = useState<string | null>(null);
  const [editForm, setEditForm] = useState<RoomFormValues>(EMPTY_FORM);
  const [editErrors, setEditErrors] = useState<RoomFormErrors>({});
  const [savingEdit, setSavingEdit] = useState(false);

  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);

  const loadRooms = useCallback(async (showLoading = true) => {
    if (showLoading) setLoading(true);
    setLoadError("");
    try {
      const rows = await getHotelRooms(hotelId);
      setRooms(rows);
    } catch (err) {
      setLoadError(backendMessage(err));
    } finally {
      setLoading(false);
    }
  }, [hotelId]);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      await Promise.resolve();
      if (cancelled) return;
      setLoading(true);
      setLoadError("");
      try {
        const rows = await getHotelRooms(hotelId);
        if (!cancelled) setRooms(rows);
      } catch (err) {
        if (!cancelled) setLoadError(backendMessage(err));
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [hotelId]);

  async function afterChange(message: string) {
    setNotice(message);
    setActionError("");
    await loadRooms();
    onRoomsChanged?.();
  }

  async function handleAdd(e: FormEvent) {
    e.preventDefault();
    if (adding) return;
    const { errors, valid } = validateRoomForm(addForm);
    const duplicate = duplicateNameError(addForm.name, rooms);
    if (duplicate) errors.name = duplicate;
    setAddErrors(errors);
    if (!valid || duplicate) return;
    setAdding(true);
    setActionError("");
    setNotice("");
    try {
      await createRoom(hotelId, {
        name: addForm.name.trim(),
        basePrice: Number(addForm.basePrice.trim()),
        maxGuests: Number(addForm.maxGuests.trim()),
        totalUnits: Number(addForm.totalUnits.trim()),
      });
      setAddForm(EMPTY_FORM);
      setAddErrors({});
      await afterChange("Room added.");
    } catch (err) {
      setActionError(backendMessage(err));
    } finally {
      setAdding(false);
    }
  }

  function startEdit(room: Room) {
    setEditingId(room.id);
    setEditForm(formFromRoom(room));
    setEditErrors({});
    setConfirmDeleteId(null);
    setActionError("");
    setNotice("");
  }

  async function handleSaveEdit(roomId: string) {
    if (savingEdit) return;
    const { errors, valid } = validateRoomForm(editForm);
    const duplicate = duplicateNameError(editForm.name, rooms, roomId);
    if (duplicate) errors.name = duplicate;
    setEditErrors(errors);
    if (!valid || duplicate) return;
    setSavingEdit(true);
    setActionError("");
    setNotice("");
    try {
      await updateRoom(roomId, {
        name: editForm.name.trim(),
        basePrice: Number(editForm.basePrice.trim()),
        maxGuests: Number(editForm.maxGuests.trim()),
        totalUnits: Number(editForm.totalUnits.trim()),
      });
      setEditingId(null);
      await afterChange("Room updated.");
    } catch (err) {
      setActionError(backendMessage(err));
    } finally {
      setSavingEdit(false);
    }
  }

  async function handleDelete(roomId: string) {
    if (deletingId) return;
    setDeletingId(roomId);
    setActionError("");
    setNotice("");
    try {
      await deleteRoom(roomId);
      setConfirmDeleteId(null);
      await afterChange("Room deleted.");
    } catch (err) {
      if (err instanceof ApiError && err.status === 409) {
        setActionError("This room has bookings and cannot be deleted.");
      } else {
        setActionError(backendMessage(err));
      }
    } finally {
      setDeletingId(null);
    }
  }

  const inputClass = "w-full rounded-lg border border-border bg-surface px-3 py-2 text-sm text-ink outline-none focus:border-brand-500";
  const cheapest = rooms.reduce<number | null>(
    (min, room) => (min === null ? room.basePrice : Math.min(min, room.basePrice)),
    null,
  );

  return (
    <section className="rounded-card border border-border/20 bg-surface p-5 shadow-sm">
      <div className="mb-4">
        <h2 className="text-lg font-semibold">Rooms</h2>
        <p className="mt-0.5 text-xs text-ink-soft">
          {rooms.length} room type{rooms.length === 1 ? "" : "s"}
          {cheapest !== null ? ` · From NPR ${cheapest.toLocaleString("en-US")}` : ""}
        </p>
        <p className="mt-0.5 text-xs text-ink-soft">Room prices set the hotel&apos;s &quot;From&quot; price.</p>
      </div>

      {loadError && (
        <div className="mb-4 space-y-2">
          <p role="alert" className="text-sm text-red-600">{loadError}</p>
          <button type="button" onClick={() => void loadRooms()} className="text-sm font-semibold text-brand-600 hover:underline">
            Try again
          </button>
        </div>
      )}

      {notice && <p role="status" className="mb-4 text-sm font-medium text-emerald-700 dark:text-emerald-400">{notice}</p>}
      {actionError && <p role="alert" className="mb-4 text-sm text-red-600">{actionError}</p>}

      {loading ? (
        <div className="space-y-3">
          {[1, 2].map((n) => <Skeleton key={n} className="h-14" />)}
        </div>
      ) : rooms.length === 0 ? (
        <p className="mb-5 rounded-lg border border-dashed border-border/20 py-8 text-center text-sm text-ink-soft">
          No rooms yet. Add a room to set a price.
        </p>
      ) : (
        <div className="mb-6 overflow-x-auto">
          <table className="w-full min-w-[560px] text-left text-sm">
            <thead className="border-b border-border/20 text-xs text-ink-soft">
              <tr>
                <th className="px-2 py-2 font-semibold">Room</th>
                <th className="px-2 py-2 font-semibold">Price / night</th>
                <th className="px-2 py-2 font-semibold">Max guests</th>
                <th className="px-2 py-2 font-semibold">Units</th>
                <th className="px-2 py-2"><span className="sr-only">Actions</span></th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border/10">
              {rooms.map((room) => {
                const isEditing = editingId === room.id;
                const isDeleting = confirmDeleteId === room.id;
                return (
                  <tr key={room.id} className="align-top">
                    {isEditing ? (
                      <>
                        <td className="px-2 py-2">
                          <input aria-label="Room name" list="room-name-suggestions" value={editForm.name} onChange={(e) => setEditForm((v) => ({ ...v, name: e.target.value }))} className={inputClass} maxLength={100} />
                          <FieldError message={editErrors.name} />
                        </td>
                        <td className="px-2 py-2">
                          <input aria-label="Price per night" type="number" min={250} max={100000} step={1} value={editForm.basePrice} onChange={(e) => setEditForm((v) => ({ ...v, basePrice: e.target.value }))} className={inputClass} />
                          <FieldError message={editErrors.basePrice} />
                        </td>
                        <td className="px-2 py-2">
                          <input aria-label="Max guests" type="number" min={1} max={20} step={1} value={editForm.maxGuests} onChange={(e) => setEditForm((v) => ({ ...v, maxGuests: e.target.value }))} className={inputClass} />
                          <FieldError message={editErrors.maxGuests} />
                        </td>
                        <td className="px-2 py-2">
                          <input aria-label="Units" type="number" min={1} max={100} step={1} value={editForm.totalUnits} onChange={(e) => setEditForm((v) => ({ ...v, totalUnits: e.target.value }))} className={inputClass} />
                          <FieldError message={editErrors.totalUnits} />
                        </td>
                        <td className="px-2 py-2">
                          <div className="flex items-center gap-2">
                            <button type="button" onClick={() => void handleSaveEdit(room.id)} disabled={savingEdit} className="rounded-full bg-brand-500 px-3 py-1.5 text-xs font-semibold text-white hover:bg-brand-600 disabled:opacity-50">
                              {savingEdit ? "Saving…" : "Save"}
                            </button>
                            <button type="button" onClick={() => { setEditingId(null); setEditErrors({}); }} disabled={savingEdit} className="text-xs font-semibold text-ink-soft hover:underline disabled:opacity-50">
                              Cancel
                            </button>
                          </div>
                        </td>
                      </>
                    ) : (
                      <>
                        <td className="px-2 py-3 font-medium">{room.name}</td>
                        <td className="px-2 py-3 text-ink-soft">NPR {room.basePrice.toLocaleString("en-US")}</td>
                        <td className="px-2 py-3 text-ink-soft">{room.maxGuests}</td>
                        <td className="px-2 py-3 text-ink-soft">{room.totalUnits}</td>
                        <td className="px-2 py-3">
                          {isDeleting ? (
                            <div className="flex items-center gap-2">
                              <span className="text-xs text-ink-soft">Delete?</span>
                              <button type="button" onClick={() => void handleDelete(room.id)} disabled={deletingId === room.id} className="text-xs font-semibold text-red-600 hover:underline disabled:opacity-50">
                                {deletingId === room.id ? "Deleting…" : "Delete"}
                              </button>
                              <button type="button" onClick={() => setConfirmDeleteId(null)} disabled={deletingId === room.id} className="text-xs font-semibold text-ink-soft hover:underline disabled:opacity-50">
                                Cancel
                              </button>
                            </div>
                          ) : (
                            <div className="flex items-center gap-1">
                              <button type="button" onClick={() => startEdit(room)} aria-label={`Edit ${room.name}`} className="rounded-full p-2 text-ink-soft hover:bg-bg">
                                <Pencil aria-hidden className="size-4" />
                              </button>
                              <button type="button" onClick={() => { setConfirmDeleteId(room.id); setEditingId(null); setActionError(""); setNotice(""); }} aria-label={`Delete ${room.name}`} className="rounded-full p-2 text-ink-soft hover:bg-bg hover:text-red-600">
                                <Trash2 aria-hidden className="size-4" />
                              </button>
                            </div>
                          )}
                        </td>
                      </>
                    )}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      <datalist id="room-name-suggestions">
        {ROOM_NAME_SUGGESTIONS.map((name) => (
          <option key={name} value={name} />
        ))}
      </datalist>

      <form onSubmit={handleAdd} className="space-y-3 rounded-lg border border-border/40 bg-bg/30 p-4">
        <div className="flex flex-wrap items-center gap-2">
          <Plus aria-hidden className="size-4 text-brand-600" />
          <h3 className="text-sm font-semibold">Add room</h3>
          <div className="flex flex-wrap gap-2">
            {["Standard", "Deluxe", "Super Deluxe", "Suite", "Family"].map((name) => (
              <button
                key={name}
                type="button"
                onClick={() => {
                  setAddForm((v) => ({ ...v, name }));
                  setAddErrors({});
                }}
                className="rounded-full border border-brand-500 px-2.5 py-1 text-[11px] font-semibold text-brand-600 hover:bg-brand-50 dark:hover:bg-brand-500/10"
              >
                Add {name}
              </button>
            ))}
          </div>
        </div>
        <div className="grid gap-3 sm:grid-cols-2">
          <div>
            <label htmlFor="add-room-name" className="mb-1 block text-xs font-semibold uppercase tracking-wide text-ink-soft">Room name</label>
            <input id="add-room-name" list="room-name-suggestions" value={addForm.name} onChange={(e) => setAddForm((v) => ({ ...v, name: e.target.value }))} className={inputClass} maxLength={100} />
            <FieldError message={addErrors.name} />
          </div>
          <div>
            <label htmlFor="add-room-price" className="mb-1 block text-xs font-semibold uppercase tracking-wide text-ink-soft">Price per night (NPR)</label>
            <input id="add-room-price" type="number" min={250} max={100000} step={1} value={addForm.basePrice} onChange={(e) => setAddForm((v) => ({ ...v, basePrice: e.target.value }))} className={inputClass} />
            <FieldError message={addErrors.basePrice} />
          </div>
          <div>
            <label htmlFor="add-room-guests" className="mb-1 block text-xs font-semibold uppercase tracking-wide text-ink-soft">Max guests</label>
            <input id="add-room-guests" type="number" min={1} max={20} step={1} value={addForm.maxGuests} onChange={(e) => setAddForm((v) => ({ ...v, maxGuests: e.target.value }))} className={inputClass} />
            <FieldError message={addErrors.maxGuests} />
          </div>
          <div>
            <label htmlFor="add-room-units" className="mb-1 block text-xs font-semibold uppercase tracking-wide text-ink-soft">Units</label>
            <input id="add-room-units" type="number" min={1} max={100} step={1} value={addForm.totalUnits} onChange={(e) => setAddForm((v) => ({ ...v, totalUnits: e.target.value }))} className={inputClass} />
            <FieldError message={addErrors.totalUnits} />
          </div>
        </div>
        <button type="submit" disabled={adding} className="rounded-full bg-brand-500 px-4 py-2 text-sm font-semibold text-white hover:bg-brand-600 disabled:opacity-50">
          {adding ? "Adding…" : "Add room"}
        </button>
      </form>
    </section>
  );
}