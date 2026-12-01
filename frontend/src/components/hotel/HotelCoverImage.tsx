"use client";

import { useState } from "react";
import { useHotelCover, type CoverHotel } from "@/lib/use-hotel-cover";

interface HotelCoverImageProps {
  hotel: CoverHotel;
  className?: string;
  sizes?: string;
  priority?: boolean;
}

function CoverImageBody({
  hotel,
  className = "",
  sizes,
  priority = false,
}: HotelCoverImageProps) {
  const { src, loading, ref } = useHotelCover(hotel);
  const [loaded, setLoaded] = useState(false);
  const [failed, setFailed] = useState(false);
  const initial = hotel.name.trim().charAt(0).toUpperCase() || "H";

  const showImage = Boolean(src) && !failed;

  return (
    <div
      ref={ref}
      className={`relative aspect-[4/3] w-full overflow-hidden bg-surface ${className}`}
    >
      {loading && (
        <div
          aria-hidden="true"
          className="absolute inset-0 animate-pulse bg-ink/10 motion-reduce:animate-none"
        />
      )}

      {showImage ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={src ?? undefined}
          alt=""
          aria-hidden="true"
          loading="lazy"
          decoding="async"
          fetchPriority={priority ? "high" : undefined}
          sizes={sizes}
          onLoad={() => setLoaded(true)}
          onError={() => setFailed(true)}
          className={`absolute inset-0 block h-full w-full object-cover text-transparent transition-opacity duration-300 motion-reduce:transition-none ${
            loaded ? "opacity-100" : "opacity-0"
          }`}
        />
      ) : null}

      {!loading && !showImage ? (
        <div
          aria-hidden="true"
          className="absolute inset-0 flex flex-col items-center justify-center gap-1 bg-gradient-to-br from-brand-50 via-surface to-bg px-3 text-center dark:from-brand-500/15 dark:via-surface dark:to-bg"
        >
          <span className="flex size-12 items-center justify-center rounded-full bg-brand-100 text-xl font-semibold text-brand-700 dark:bg-brand-500/20 dark:text-brand-100">
            {initial}
          </span>
          <span className="line-clamp-2 max-w-full text-xs font-medium text-ink-soft">{hotel.name}</span>
        </div>
      ) : null}
    </div>
  );
}

/** Card cover with a loading skeleton and a themed initial/name fallback. */
export function HotelCoverImage(props: HotelCoverImageProps) {
  const { hotel } = props;
  return (
    <CoverImageBody
      key={`${hotel.id}:${hotel.name}:${hotel.imageUrl ?? ""}`}
      {...props}
    />
  );
}

export default HotelCoverImage;
