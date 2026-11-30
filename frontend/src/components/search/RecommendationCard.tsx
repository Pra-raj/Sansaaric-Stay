"use client";

import { useEffect } from "react";
import type { Hotel } from "@/types";
import Link from "next/link";
import { trackEvent } from "@/lib/api-client";
import { useSaved } from "@/lib/saved-context";
import { getSeedMedia } from "@/lib/seed-media";
import { guestPriceLabel, hasHotelPrice } from "@/lib/hotel-price";

// Survives filter-driven unmount/remount so one card emits one impression.
const impressed = new Set<string>();

function RecommendationCard({
  hotel,
  surface = "search",
}: {
  hotel: Hotel;
  surface?: string;
}) {
  const { isSaved, toggleSaved } = useSaved();
  const saved = isSaved(hotel.id);
  const media = getSeedMedia(hotel.name);

  useEffect(() => {
    if (impressed.has(hotel.id)) return;
    impressed.add(hotel.id);
    void trackEvent("hotel", hotel.id, "impression", { source_surface: surface });
  }, [hotel.id, surface]);

  return (
    <Link
      href={`/hotels/${hotel.id}`}
      onClick={() => {
        void trackEvent("hotel", hotel.id, "click", { source_surface: surface });
      }}
      className="motion-lift group flex h-full flex-col overflow-hidden rounded-card border border-border bg-surface shadow-sm ring-1 ring-overlay/[0.05]"
    >
      {media ? (
        <div className="h-36 shrink-0 overflow-hidden">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={media.images[0]}
            alt={hotel.name}
            loading="lazy"
            decoding="async"
            className="h-full w-full object-cover"
          />
        </div>
      ) : (
        <div className="flex h-36 shrink-0 items-center justify-center bg-brand-100 text-xs text-brand-600">
          [ thumbnail placeholder ]
        </div>
      )}
      <div className="space-y-1 p-4">
        <div className="flex items-start justify-between">
          <h3 className="font-semibold">{hotel.name}</h3>
          <button
            aria-label={saved ? "Remove from saved" : "Save"}
            onClick={(e) => {
              e.preventDefault();
              toggleSaved(hotel.id);
              void trackEvent("hotel", hotel.id, saved ? "unsave" : "save", {
                source_surface: surface,
              });
            }}
            className={`motion-press ${saved ? "text-red-500" : "text-ink-soft hover:text-red-500"}`}
          >
            {saved ? "♥" : "♡"}
          </button>
        </div>
        <p className="text-sm text-ink-soft">{hotel.location}</p>
        <p className="text-sm">★ {hotel.rating.toFixed(1)}</p>
        <p className="text-sm font-semibold">
          {guestPriceLabel(hotel.startingPrice)}
          {hasHotelPrice(hotel.startingPrice) ? " / night" : ""}
        </p>
      </div>
    </Link>
  );
}

export default RecommendationCard;