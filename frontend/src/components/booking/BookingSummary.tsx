"use client";

import { useEffect, useState } from "react";
import { getHotelMedia } from "@/lib/api-client";
import { isMockAllowed } from "@/lib/admin-security";
import {
  formatHotelPrice,
  guestPriceLabel,
  hasHotelPrice,
} from "@/lib/hotel-price";
import { getSeedMedia } from "@/lib/seed-media";
import type { BookingDraft } from "@/types";

export default function BookingSummary({ draft }: { draft: BookingDraft }) {
  const [hotelPhoto, setHotelPhoto] = useState<{
    hotelId: string;
    url: string | null;
  } | null>(null);

  useEffect(() => {
    let alive = true;
    getHotelMedia(draft.hotelId)
      .then((media) => {
        if (alive) {
          setHotelPhoto({
            hotelId: draft.hotelId,
            url: media?.photos[0]?.url ?? null,
          });
        }
      })
      .catch(() => {
        if (alive) setHotelPhoto({ hotelId: draft.hotelId, url: null });
      });
    return () => {
      alive = false;
    };
  }, [draft.hotelId]);

  const photoUrl = hotelPhoto?.hotelId === draft.hotelId ? hotelPhoto.url : null;
  const seed =
    !photoUrl && isMockAllowed() ? getSeedMedia(draft.hotelName) : null;
  const imageUrl = photoUrl ?? seed?.images[0] ?? null;
  const priced = hasHotelPrice(draft.pricePerNight);

  return (
    <div className="h-fit space-y-4 rounded-card border border-black/5 bg-surface p-5 md:sticky md:top-24">
      {imageUrl ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={imageUrl}
          alt={draft.hotelName}
          className="h-24 w-full rounded-lg object-cover"
        />
      ) : (
        <div
          aria-label={draft.hotelName}
          className="flex h-24 items-center justify-center rounded-lg bg-brand-100 text-xl font-semibold text-brand-600"
        >
          <span aria-hidden="true">
            {draft.hotelName.charAt(0).toUpperCase()}
          </span>
          <span className="sr-only">{draft.hotelName}</span>
        </div>
      )}
      <div>
        <h3 className="font-semibold">{draft.hotelName}</h3>
      </div>
      <dl className="space-y-2 text-sm">
        <Row label="Check-in" value={draft.checkIn} />
        <Row label="Check-out" value={draft.checkOut} />
        <Row label="Guests" value={String(draft.guests)} />
        <Row
          label={
            priced
              ? `${formatHotelPrice(draft.pricePerNight)} × ${draft.nights} nights`
              : "Room price"
          }
          value={
            priced
              ? formatHotelPrice(draft.pricePerNight * draft.nights)
              : guestPriceLabel(draft.pricePerNight)
          }
        />
        <div className="flex justify-between border-t border-black/10 pt-3 text-base font-semibold">
          <span>Estimated total (nights × room price)</span>
          <span>
            {priced
              ? formatHotelPrice(draft.pricePerNight * draft.nights)
              : guestPriceLabel(draft.pricePerNight)}
          </span>
        </div>
      </dl>
    </div>
  );
}

function Row({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex justify-between text-ink-soft">
      <dt>{label}</dt>
      <dd className="text-ink">{value}</dd>
    </div>
  );
}
