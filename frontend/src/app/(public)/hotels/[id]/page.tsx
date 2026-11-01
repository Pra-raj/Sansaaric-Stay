import type { Metadata } from "next";
import { notFound } from "next/navigation";
import {
  Car,
  Check,
  Coffee,
  Dumbbell,
  Flame,
  Leaf,
  MapPin,
  Mountain,
  Star,
  Tv,
  Waves,
  Wifi,
  Wine,
} from "lucide-react";
import { HotelBookingAside } from "@/components/booking/HotelBookingAside";
import { getHotelById, getHotelReviews } from "@/lib/api-client";
import { getSeedMedia } from "@/lib/seed-media";
import { HotelGallery } from "@/components/hotel/HotelGallery";
import { TrackHotelView } from "@/components/hotel/TrackHotelView";

export async function generateMetadata({
  params,
}: {
  params: Promise<{ id: string }>;
}): Promise<Metadata> {
  const { id } = await params;
  const hotel = await getHotelById(id);
  if (!hotel) return { title: "Hotel not found" };
  return {
    title: hotel.name,
    description: hotel.description,
    openGraph: {
      title: `${hotel.name} — Sansaaric Stay`,
      description: hotel.description,
      type: "website",
    },
  };
}

// Keyword-matched amenity icons. Unknown amenities get a plain check.
const amenityIcons: { match: RegExp; icon: typeof Check }[] = [
  { match: /wi-?fi|internet/i, icon: Wifi },
  { match: /breakfast|coffee|tea|caf[eé]|restaurant|dining|kitchen|meal/i, icon: Coffee },
  { match: /parking|pickup|airport|transport|shuttle|taxi/i, icon: Car },
  { match: /tv|cable|netflix/i, icon: Tv },
  { match: /fireplace|heating|heater/i, icon: Flame },
  { match: /mountain|himalaya|view|sunrise|sunset|terrace|balcony/i, icon: Mountain },
  { match: /pool|lake|river|swim|sauna|jacuzzi|hot tub/i, icon: Waves },
  { match: /gym|fitness|yoga/i, icon: Dumbbell },
  { match: /bar|wine|beer/i, icon: Wine },
  { match: /garden|jungle|nature|park/i, icon: Leaf },
];

function AmenityIcon({ name }: { name: string }) {
  const entry = amenityIcons.find((e) => e.match.test(name));
  const Icon = entry ? entry.icon : Check;
  return <Icon className="h-4 w-4 shrink-0 text-brand-700 dark:text-brand-300" aria-hidden="true" />;
}

export default async function HotelDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const hotel = await getHotelById(id);
  if (!hotel) notFound();
  const reviews = await getHotelReviews(hotel.id);
  const media = getSeedMedia(hotel.name);

  const jsonLd = {
    "@context": "https://schema.org",
    "@type": "Hotel",
    name: hotel.name,
    description: hotel.description,
    address: hotel.location,
    starRating: { "@type": "Rating", ratingValue: hotel.rating },
    priceRange: `NPR ${hotel.startingPrice}`,
  };

  const avgRating =
    reviews.length > 0
      ? reviews.reduce((sum, r) => sum + r.rating, 0) / reviews.length
      : hotel.rating;

  return (
    <div className="mx-auto max-w-7xl px-4 py-8 pb-28 lg:pb-8">
      <TrackHotelView hotelId={hotel.id} />
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{
          __html: JSON.stringify(jsonLd).replace(/</g, "\\u003c"),
        }}
      />
      <div className="grid grid-cols-1 gap-8 lg:grid-cols-[1fr_360px]">
        {/* Left: photo/video gallery + info */}
        <div className="min-w-0 space-y-8">
          {media ? (
            <HotelGallery media={media} name={hotel.name} />
          ) : (
            <div
              role="img"
              aria-label={`Photos coming soon for ${hotel.name}`}
              className="neo-raised flex aspect-video w-full flex-col items-center justify-center gap-2 rounded-card text-brand-700 dark:text-brand-300"
            >
              <MapPin className="h-8 w-8" aria-hidden="true" />
              <span className="text-sm font-semibold">
                Photos coming soon for this stay
              </span>
            </div>
          )}

          <div>
            <div className="flex flex-wrap items-center gap-2">
              <span className="neo-pressed rounded-full px-3 py-1 text-xs font-semibold text-brand-700 dark:text-brand-300">
                {hotel.propertyType}
              </span>
            </div>
            <h1 className="mt-3 text-balance text-3xl font-bold tracking-tight md:text-4xl">
              {hotel.name}
            </h1>
            <p className="mt-2 flex flex-wrap items-center gap-x-2 gap-y-1 text-sm text-ink-soft">
              <span>{hotel.location}</span>
              {hotel.rating > 0 ? (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="inline-flex items-center gap-1 font-semibold text-ink">
                    <Star
                      className="h-4 w-4 text-accent-500"
                      fill="currentColor"
                      aria-hidden="true"
                    />
                    <span className="tnum">{hotel.rating.toFixed(1)}</span>
                  </span>
                </>
              ) : (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="neo-pressed rounded-full px-2.5 py-0.5 text-xs font-semibold text-brand-700 dark:text-brand-300">
                    New listing
                  </span>
                </>
              )}
            </p>
            {hotel.tags.length > 0 && (
              <div className="mt-3 flex flex-wrap gap-2">
                {hotel.tags.map((tag) => (
                  <span
                    key={tag}
                    className="neo-pressed rounded-full px-3 py-1 text-xs font-medium text-ink-soft"
                  >
                    {tag}
                  </span>
                ))}
              </div>
            )}
            <p className="mt-4 max-w-[70ch] text-sm leading-relaxed text-ink-soft md:text-base">
              {hotel.description}
            </p>
          </div>

          {hotel.amenities.length > 0 && (
            <div>
              <h2 className="mb-3 text-lg font-bold">Amenities</h2>
              <ul className="grid grid-cols-2 gap-2 sm:grid-cols-3">
                {hotel.amenities.map((amenity) => (
                  <li
                    key={amenity}
                    className="neo-sm flex items-center gap-2.5 rounded-field px-3.5 py-2.5 text-sm text-ink"
                  >
                    <AmenityIcon name={amenity} />
                    {amenity}
                  </li>
                ))}
              </ul>
            </div>
          )}

          {reviews.length > 0 && (
            <div>
              <div className="mb-4 flex items-baseline gap-3">
                <h2 className="text-lg font-bold">Reviews</h2>
                <p className="tnum flex items-center gap-1.5 text-sm text-ink-soft">
                  <Star
                    className="h-4 w-4 text-accent-500"
                    fill="currentColor"
                    aria-hidden="true"
                  />
                  <span className="font-bold text-ink">
                    {avgRating.toFixed(1)}
                  </span>
                  · {reviews.length}{" "}
                  {reviews.length === 1 ? "review" : "reviews"}
                </p>
              </div>
              <div className="space-y-3">
                {reviews.map((review) => (
                  <div
                    key={review.id}
                    className="neo-raised rounded-card p-4"
                  >
                    <div className="flex items-center justify-between text-sm font-semibold">
                      <span>{review.authorName}</span>
                      <span className="tnum inline-flex items-center gap-1">
                        <Star
                          className="h-3.5 w-3.5 text-accent-500"
                          fill="currentColor"
                          aria-hidden="true"
                        />
                        {review.rating}
                      </span>
                    </div>
                    <p className="mt-1 text-sm leading-relaxed text-ink-soft">
                      {review.comment}
                    </p>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>

        <HotelBookingAside hotel={hotel} />
      </div>
    </div>
  );
}
