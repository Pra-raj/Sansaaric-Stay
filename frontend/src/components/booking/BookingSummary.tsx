"use client";

import { HotelCoverImage } from "@/components/hotel/HotelCoverImage";
import {
  formatHotelPrice,
  guestPriceLabel,
  hasHotelPrice,
} from "@/lib/hotel-price";
import type { BookingDraft } from "@/types";

export default function BookingSummary({ draft }: { draft: BookingDraft }) {
  const priced = hasHotelPrice(draft.pricePerNight);

  return (
    <div className="h-fit space-y-4 rounded-card border border-black/5 bg-surface p-5 md:sticky md:top-24">
      <HotelCoverImage
        hotel={{ id: draft.hotelId, name: draft.hotelName }}
        className="h-24 w-full rounded-lg"
        sizes="(max-width: 768px) 100vw, 20rem"
      />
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
