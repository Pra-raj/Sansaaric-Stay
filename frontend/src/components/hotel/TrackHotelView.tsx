"use client";

import { useEffect } from "react";
import { postEvent } from "@/lib/events";

// A hotel-page "view" means ≥10 s of dwell (design doc §3); the beacon fires
// late on purpose, so quick bounces are not classified as interested views.
export function TrackHotelView({ hotelId }: { hotelId: string }) {
  useEffect(() => {
    const timer = setTimeout(() => {
      postEvent("view", hotelId, { source_surface: "detail" });
    }, 10_000);
    return () => clearTimeout(timer);
  }, [hotelId]);
  return null;
}
