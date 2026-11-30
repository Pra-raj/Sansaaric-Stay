"use client";

import type { Hotel } from "@/types";
import Link from "next/link";
import { useSaved } from "@/lib/saved-context";
import { HotelCoverImage } from "@/components/hotel/HotelCoverImage";
import { guestPriceLabel, hasHotelPrice } from "@/lib/hotel-price";

function RecommendationCard({ hotel }: { hotel: Hotel }) {
  const { isSaved, toggleSaved } = useSaved();
  const saved = isSaved(hotel.id);

  return (
    <Link
      href={`/hotels/${hotel.id}`}
      className="motion-lift group flex h-full flex-col overflow-hidden rounded-card border border-border bg-surface shadow-sm ring-1 ring-overlay/[0.05]"
    >
      <HotelCoverImage hotel={hotel} className="h-36 shrink-0" sizes="(max-width: 640px) 100vw, 25vw" />
      <div className="space-y-1 p-4">
        <div className="flex items-start justify-between">
          <h3 className="font-semibold">{hotel.name}</h3>
          <button
            aria-label={saved ? "Remove from saved" : "Save"}
            onClick={(e) => {
              e.preventDefault();
              toggleSaved(hotel.id);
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