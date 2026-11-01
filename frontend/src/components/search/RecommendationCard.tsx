"use client";

import { useEffect, useRef } from "react";
import type { Hotel } from "@/types";
import Link from "next/link";
import { Heart, MapPin, Star } from "lucide-react";
import { useSaved } from "@/lib/saved-context";
import { getSeedMedia } from "@/lib/seed-media";
import { postEvent, type EventSurface } from "@/lib/events";

function RecommendationCard({
  hotel,
  surface = "home",
  list,
}: {
  hotel: Hotel;
  surface?: EventSurface;
  list?: string;
}) {
  const { isSaved, toggleSaved } = useSaved();
  const saved = isSaved(hotel.id);
  const media = getSeedMedia(hotel.name);
  const impressionSent = useRef(false);

  useEffect(() => {
    // StrictMode double-mounts must not double-count impressions.
    if (impressionSent.current) return;
    impressionSent.current = true;
    postEvent("impression", hotel.id, { source_surface: surface, list });
  }, [hotel.id, surface, list]);

  const trackClick = () =>
    postEvent("click", hotel.id, { source_surface: surface, list });

  return (
    <Link
      href={`/hotels/${hotel.id}`}
      onClick={trackClick}
      className="neo-raised neo-pressable group block overflow-hidden rounded-card"
    >
      {media ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={media.images[0]}
          alt={hotel.name}
          loading="lazy"
          className="h-44 w-full object-cover"
        />
      ) : (
        <div
          role="img"
          aria-label={`Photo coming soon for ${hotel.name}`}
          className="flex h-44 w-full flex-col items-center justify-center gap-1.5 bg-brand-100 text-brand-700 dark:bg-brand-900/50 dark:text-brand-300"
        >
          <MapPin className="h-6 w-6" aria-hidden="true" />
          <span className="text-xs font-semibold">{hotel.propertyType}</span>
        </div>
      )}
      <div className="space-y-1 p-4">
        <div className="flex items-start justify-between gap-2">
          <h3 className="font-semibold leading-snug group-hover:text-brand-700 dark:group-hover:text-brand-300">
            {hotel.name}
          </h3>
          <button
            aria-label={saved ? "Remove from saved" : "Save"}
            aria-pressed={saved}
            onClick={(e) => {
              e.preventDefault();
              toggleSaved(hotel.id);
            }}
            className={`shrink-0 rounded-full p-1 transition-colors ${
              saved
                ? "text-red-500"
                : "text-ink-soft hover:text-red-500"
            }`}
          >
            <Heart
              className="h-4 w-4"
              fill={saved ? "currentColor" : "none"}
              aria-hidden="true"
            />
          </button>
        </div>
        <p className="text-sm text-ink-soft">{hotel.location}</p>
        {hotel.rating > 0 ? (
          <p className="flex items-center gap-1 text-sm">
            <Star
              className="h-3.5 w-3.5 text-accent-500"
              fill="currentColor"
              aria-hidden="true"
            />
            <span className="tnum">{hotel.rating.toFixed(1)}</span>
          </p>
        ) : (
          <p>
            <span className="neo-pressed rounded-full px-2.5 py-0.5 text-xs font-semibold text-brand-700 dark:text-brand-300">
              New
            </span>
          </p>
        )}
        <p className="tnum text-sm font-semibold">
          NPR {hotel.startingPrice.toLocaleString()} / night
        </p>
      </div>
    </Link>
  );
}

export default RecommendationCard;
