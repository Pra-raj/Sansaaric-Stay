import Link from "next/link";
import { ArrowRight, Play } from "lucide-react";
import { getHotels } from "@/lib/api-client";
import { getSeedMedia } from "@/lib/seed-media";

export default async function ReelsStrip() {
  const hotels = await getHotels();
  const reels = hotels.filter((h) => getSeedMedia(h.name)?.video);
  if (reels.length === 0) return null;

  return (
    <section aria-label="Stay reels" className="py-12 md:py-14">
      <div className="mx-auto max-w-7xl px-4">
        <div className="mb-6 flex items-end justify-between gap-4">
          <h2 className="text-3xl font-bold tracking-tight md:text-4xl">
            Watch the stays
          </h2>
          <Link
            href="/reels"
            className="inline-flex shrink-0 items-center gap-1.5 text-sm font-semibold text-brand-700 hover:underline dark:text-brand-300"
          >
            All reels
            <ArrowRight className="h-4 w-4" aria-hidden="true" />
          </Link>
        </div>
      </div>
      <div className="mx-auto max-w-7xl px-4">
        <div className="flex snap-x snap-mandatory gap-4 overflow-x-auto pb-2">
          {reels.map((hotel, i) => {
            const media = getSeedMedia(hotel.name);
            return (
              <Link
                key={hotel.id}
                href="/reels"
                aria-label={`Watch reels, starting with ${hotel.name}`}
                className="reveal group w-40 shrink-0 snap-start overflow-hidden rounded-card neo-raised neo-pressable md:w-48"
                style={{ "--reveal-delay": `${Math.min(i, 6) * 60}ms` } as React.CSSProperties}
              >
                <span className="relative block h-56 w-full md:h-64">
                  {media?.images[0] ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img
                      src={media.images[0]}
                      alt=""
                      loading="lazy"
                      className="h-full w-full object-cover"
                    />
                  ) : (
                    <span className="flex h-full w-full items-center justify-center bg-brand-100 text-brand-700 dark:bg-brand-900/50 dark:text-brand-300">
                      {hotel.propertyType}
                    </span>
                  )}
                  <span className="absolute inset-0 flex items-center justify-center bg-brand-950/20 transition-colors group-hover:bg-brand-950/10">
                    <span className="rounded-full bg-white/90 p-3 text-ink shadow-lg transition-transform group-hover:scale-105">
                      <Play className="h-5 w-5" fill="currentColor" aria-hidden="true" />
                    </span>
                  </span>
                </span>
                <span className="block truncate p-3 text-sm font-semibold">
                  {hotel.name}
                </span>
              </Link>
            );
          })}
        </div>
      </div>
    </section>
  );
}
