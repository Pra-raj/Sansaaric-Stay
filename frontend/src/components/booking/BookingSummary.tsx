import { MapPin } from "lucide-react";
import { getSeedMedia } from "@/lib/seed-media";
import type { BookingDraft } from "@/types";

export default function BookingSummary({ draft }: { draft: BookingDraft }) {
  const media = getSeedMedia(draft.hotelName);
  return (
    <div className="neo-raised h-fit space-y-4 rounded-card p-5 lg:sticky lg:top-24">
      {media ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={media.images[0]}
          alt={draft.hotelName}
          loading="lazy"
          className="h-24 w-full rounded-field object-cover"
        />
      ) : (
        <div
          role="img"
          aria-label={`Photo coming soon for ${draft.hotelName}`}
          className="flex h-24 w-full flex-col items-center justify-center gap-1 rounded-field bg-brand-100 text-brand-700 dark:bg-brand-900/50 dark:text-brand-300"
        >
          <MapPin className="h-5 w-5" aria-hidden="true" />
          <span className="px-2 text-center text-[11px] font-semibold">
            {draft.hotelName}
          </span>
        </div>
      )}
      <div>
        <h3 className="font-bold">{draft.hotelName}</h3>
      </div>
      <dl className="space-y-2 text-sm">
        <Row label="Check-in" value={draft.checkIn} />
        <Row label="Check-out" value={draft.checkOut} />
        <Row label="Guests" value={String(draft.guests)} />
        <Row
          label={`NPR ${draft.pricePerNight.toLocaleString()} × ${draft.nights} ${draft.nights === 1 ? "night" : "nights"}`}
          value={`NPR ${(draft.pricePerNight * draft.nights).toLocaleString()}`}
        />
        <Row
          label="Service fee"
          value={`NPR ${draft.serviceFee.toLocaleString()}`}
        />
        <div className="tnum flex justify-between border-t border-border/70 pt-3 text-base font-bold">
          <dt>Total</dt>
          <dd>NPR {draft.total.toLocaleString()}</dd>
        </div>
      </dl>
    </div>
  );
}

function Row({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex justify-between gap-3 text-ink-soft">
      <dt>{label}</dt>
      <dd className="tnum shrink-0 text-ink">{value}</dd>
    </div>
  );
}
