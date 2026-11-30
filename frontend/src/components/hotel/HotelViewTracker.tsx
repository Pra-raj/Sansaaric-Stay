"use client";

import { useEffect, useRef } from "react";
import { trackEvent } from "@/lib/api-client";

/** Emits one `view` event when a stay page is actually rendered on the client. */
export function HotelViewTracker({ hotelId }: { hotelId: string }) {
  const sent = useRef(false);

  useEffect(() => {
    if (sent.current) return;
    sent.current = true;
    void trackEvent("hotel", hotelId, "view", { source_surface: "hotel_detail" });
  }, [hotelId]);

  return null;
}
