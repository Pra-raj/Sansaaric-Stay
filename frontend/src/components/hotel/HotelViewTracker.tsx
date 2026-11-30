"use client";

import { useEffect, useRef } from "react";
import { trackEvent } from "@/lib/api-client";

/** Emits one `view` event when a stay page is actually rendered on the client. */
export function HotelViewTracker({ hotelId }: { hotelId: string }) {
  const sentFor = useRef<string | null>(null);

  useEffect(() => {
    // Next may reuse this component across /hotels/[id] transitions.
    if (sentFor.current === hotelId) return;
    sentFor.current = hotelId;
    void trackEvent("hotel", hotelId, "view", { source_surface: "detail" });
  }, [hotelId]);

  return null;
}
