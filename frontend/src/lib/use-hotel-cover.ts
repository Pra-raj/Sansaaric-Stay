"use client";

import { useEffect, useRef, useState } from "react";
import { getHotelCover } from "@/lib/api-client";
import { isMockAllowed } from "@/lib/admin-security";
import { getSeedMedia } from "@/lib/seed-media";
import type { Hotel } from "@/types";

export type CoverHotel = Pick<Hotel, "id" | "name"> & { imageUrl?: string };

/**
 * Resolves a hotel cover only when the card is near the viewport. The returned
 * ref must be attached to the card's image container. Seed photos are a
 * development-only fallback, never production data.
 */
export function useHotelCover(hotel: CoverHotel) {
  const [src, setSrc] = useState<string | null>(hotel.imageUrl ?? null);
  const [loading, setLoading] = useState(!hotel.imageUrl);
  const ref = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    let alive = true;
    // `src`/`loading` start from hotel.imageUrl; callers remount on hotel change.
    if (hotel.imageUrl) return;

    const node = ref.current;
    if (!node) return;

    let started = false;
    const start = () => {
      if (started || !alive) return;
      started = true;
      void getHotelCover(hotel.id).then((cover) => {
        if (!alive) return;
        if (cover) {
          setSrc(cover);
        } else if (isMockAllowed()) {
          setSrc(getSeedMedia(hotel.name)?.images[0] ?? null);
        } else {
          setSrc(null);
        }
        setLoading(false);
      });
    };

    if (typeof IntersectionObserver === "undefined") {
      start();
      return;
    }
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          start();
          observer.disconnect();
        }
      },
      { rootMargin: "200px" },
    );
    observer.observe(node);

    return () => {
      alive = false;
      observer.disconnect();
    };
  }, [hotel.id, hotel.imageUrl, hotel.name]);

  return { src, loading, ref };
}
