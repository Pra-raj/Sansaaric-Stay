"use client";

import {
  createContext,
  useCallback,
  useContext,
  useMemo,
  useState,
} from "react";
import { postEvent, surfaceFromLocation } from "@/lib/events";

interface SavedContextValue {
  savedIds: string[];
  isSaved: (hotelId: string) => boolean;
  toggleSaved: (hotelId: string) => void;
}

const SavedContext = createContext<SavedContextValue | undefined>(undefined);
const STORAGE_KEY = "sansaaric-saved_hotels";

export function SavedProvider({ children }: { children: React.ReactNode }) {
  const [savedIds, setSavedIds] = useState<string[]>(() => {
    try {
      return JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "[]");
    } catch {
      return [];
    }
  });

  // toggleSaved reads the persisted list (localStorage is written on every
  // toggle), so sequential toggles in the same tick see each other's writes,
  // and the callback stays stable without closing over state.
  const toggleSaved = useCallback((hotelId: string) => {
    let current: string[] = [];
    try {
      current = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "[]");
    } catch {
      current = [];
    }
    const wasSaved = current.includes(hotelId);
    const next = wasSaved
      ? current.filter((id) => id !== hotelId)
      : [...current, hotelId];
    // The local list stays the source of truth; the event syncs the signal.
    setSavedIds(next);
    localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
    postEvent(wasSaved ? "unsave" : "save", hotelId, {
      source_surface: surfaceFromLocation(),
    });
  }, []);

  const value = useMemo<SavedContextValue>(
    () => ({
      savedIds,
      isSaved: (hotelId: string) => savedIds.includes(hotelId),
      toggleSaved,
    }),
    [savedIds, toggleSaved],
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
