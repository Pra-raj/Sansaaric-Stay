"use client";

import { createContext, useContext, useMemo, useSyncExternalStore } from "react";

interface SavedContextValue {
  savedIds: string[];
  isSaved: (hotelId: string) => boolean;
  toggleSaved: (hotelId: string) => void;
}

const SavedContext = createContext<SavedContextValue | undefined>(undefined);
const STORAGE_KEY = "sansaaric-saved_hotels";
const EMPTY: string[] = [];

// A tiny external store keeps localStorage out of the initial render (server
// and client must agree) while still sharing saved ids across every consumer.
let ids: string[] | null = null;
const listeners = new Set<() => void>();

function readSaved(): string[] {
  if (ids === null) {
    try {
      const stored = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "[]");
      ids = Array.isArray(stored)
        ? stored.filter((id): id is string => typeof id === "string")
        : [];
    } catch {
      ids = [];
    }
  }
  return ids;
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function getServerSnapshot(): string[] {
  return EMPTY;
}

function writeSaved(next: string[]): void {
  ids = next;
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
  } catch {
    // Storage may be blocked; the in-memory copy still works for this session.
  }
  listeners.forEach((listener) => listener());
}

function toggleSaved(hotelId: string): void {
  const current = readSaved();
  writeSaved(
    current.includes(hotelId)
      ? current.filter((id) => id !== hotelId)
      : [...current, hotelId],
  );
}

export function SavedProvider({ children }: { children: React.ReactNode }) {
  const savedIds = useSyncExternalStore(subscribe, readSaved, getServerSnapshot);

  const value = useMemo<SavedContextValue>(
    () => ({
      savedIds,
      isSaved: (hotelId: string) => savedIds.includes(hotelId),
      toggleSaved,
    }),
    [savedIds],
  );
  return (
    <SavedContext.Provider value={value}>{children}</SavedContext.Provider>
  );
}

export function useSaved() {
  const ctx = useContext(SavedContext);
  if (!ctx) throw new Error("useSaved must be used within a SavedProvider");
  return ctx;
}
