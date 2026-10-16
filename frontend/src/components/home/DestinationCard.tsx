import Link from "next/link";
import type { Destination } from "@/types";
import { MapPin } from "lucide-react";
import { getDestinationImage } from "@/lib/seed-media";

export default function DestinationCard({
  destination,
}: {
  destination: Destination;
}) {
  const photo = getDestinationImage(destination.name);
  return (
    <Link
      href={`/search?location=${encodeURIComponent(destination.name)}`}
      className="neo-raised neo-pressable group block overflow-hidden rounded-card"
    >
      {photo ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={photo}
          alt={destination.name}
          loading="lazy"
          className="h-44 w-full object-cover md:h-48"
        />
      ) : (
        <div
          role="img"
          aria-label={`Photo coming soon for ${destination.name}`}
          className="flex h-44 w-full flex-col items-center justify-center gap-1.5 bg-brand-100 text-brand-700 md:h-48 dark:bg-brand-900/50 dark:text-brand-300"
        >
          <MapPin className="h-6 w-6" aria-hidden="true" />
          <span className="text-xs font-semibold">{destination.name}</span>
        </div>
      )}
      <div className="flex items-baseline justify-between gap-2 p-4">
        <h3 className="font-semibold group-hover:text-brand-700 dark:group-hover:text-brand-300">
          {destination.name}
        </h3>
        <p className="tnum shrink-0 text-xs text-ink-soft">
          {destination.hotelCount} {destination.hotelCount === 1 ? "stay" : "stays"}
        </p>
      </div>
    </Link>
  );
}
