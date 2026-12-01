"use client";

import { useEffect, useState, useSyncExternalStore } from "react";
import Link from "next/link";
import { Compass, Play } from "lucide-react";
import { Skeleton } from "@/components/ui/Skeleton";
import { getReels } from "@/lib/api-client";
import { formatHotelPrice, hasHotelPrice } from "@/lib/hotel-price";
import type { Reel } from "@/types";

/** Hover playback is a desktop nicety; reduced-motion users keep the poster. */
function subscribeReducedMotion(onChange: () => void): () => void {
  const query = window.matchMedia("(prefers-reduced-motion: reduce)");
  query.addEventListener("change", onChange);
  return () => query.removeEventListener("change", onChange);
}

function getReducedMotionSnapshot(): boolean {
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

function getReducedMotionServerSnapshot(): boolean {
  return false;
}

function usePrefersReducedMotion(): boolean {
  return useSyncExternalStore(
    subscribeReducedMotion,
    getReducedMotionSnapshot,
    getReducedMotionServerSnapshot,
  );
}

function ReelPoster({ reel }: { reel: Reel }) {
  if (reel.posterUrl) {
    return (
      // eslint-disable-next-line @next/next/no-img-element
      <img
        src={reel.posterUrl}
        alt=""
        loading="lazy"
        decoding="async"
        className="absolute inset-0 h-full w-full object-cover"
      />
    );
  }

  if (reel.videoUrl) {
    return (
      <video
        src={`${reel.videoUrl}#t=0.1`}
        muted
        playsInline
        preload="metadata"
        aria-hidden="true"
        tabIndex={-1}
        className="pointer-events-none absolute inset-0 h-full w-full object-cover"
      />
    );
  }

  return (
    <div
      aria-hidden="true"
      className="absolute inset-0 bg-gradient-to-b from-brand-700 to-brand-500 dark:from-brand-800 dark:to-brand-600"
    />
  );
}

function ReelTile({ reel }: { reel: Reel }) {
  const [hovered, setHovered] = useState(false);
  const [videoFailed, setVideoFailed] = useState(false);
  const reducedMotion = usePrefersReducedMotion();
  const showVideo = hovered && !reducedMotion && Boolean(reel.videoUrl) && !videoFailed;

  return (
    <Link
      href="/explore"
      aria-label={`Explore${reel.hotelName ? ` — ${reel.hotelName}` : ""}`}
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
      onFocus={() => setHovered(true)}
      onBlur={() => setHovered(false)}
      className="group relative block aspect-[9/16] w-40 shrink-0 snap-start overflow-hidden rounded-card border border-border bg-surface shadow-sm transition-[transform,box-shadow] duration-200 hover:-translate-y-0.5 hover:shadow-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500 motion-reduce:transition-none motion-reduce:hover:transform-none sm:w-48"
    >
      <ReelPoster reel={reel} />

      {showVideo && (
        <video
          src={reel.videoUrl}
          autoPlay
          muted
          loop
          playsInline
          preload="metadata"
          onError={() => setVideoFailed(true)}
          className="absolute inset-0 h-full w-full object-cover"
        />
      )}

      <div
        aria-hidden="true"
        className="absolute inset-0 bg-gradient-to-t from-overlay/85 via-overlay/10 to-transparent"
      />

      <span
        aria-hidden="true"
        className="absolute left-1/2 top-1/2 flex size-11 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full bg-overlay/40 text-on-overlay backdrop-blur transition-colors group-hover:bg-overlay/60 motion-reduce:transition-none"
      >
        <Play className="size-5 translate-x-px" fill="currentColor" />
      </span>

      <div className="absolute inset-x-0 bottom-0 p-3 text-on-overlay">
        {reel.hotelName ? (
          <p className="line-clamp-2 text-sm font-semibold leading-snug">{reel.hotelName}</p>
        ) : (
          <p className="text-sm font-semibold leading-snug">Explore stay</p>
        )}
        {reel.location && (
          <p className="mt-0.5 truncate text-xs text-on-overlay/80">{reel.location}</p>
        )}
        {hasHotelPrice(reel.startingPrice) && (
          <p className="mt-1 text-xs font-medium text-on-overlay/90">
            From {formatHotelPrice(reel.startingPrice as number)}
          </p>
        )}
      </div>
    </Link>
  );
}

function StripSkeleton() {
  return (
    <div aria-hidden="true" className="flex gap-4 overflow-x-auto pb-2">
      {[1, 2, 3, 4].map((n) => (
        <Skeleton key={n} className="aspect-[9/16] w-40 shrink-0 rounded-card sm:w-48" />
      ))}
    </div>
  );
}

type StripState = { status: "loading" } | { status: "error" } | { status: "ready"; reels: Reel[] };

/**
 * Explore strip below Recommendation. The heading is always visible so
 * guests can reach the feed; the body shows skeletons, the strip, or a friendly
 * empty/error card. Never invents videos.
 */
export function ReelsStrip() {
  const [state, setState] = useState<StripState>({ status: "loading" });

  useEffect(() => {
    let alive = true;
    getReels(8)
      .then((rows) => {
        if (alive) setState({ status: "ready", reels: Array.isArray(rows) ? rows.slice(0, 8) : [] });
      })
      .catch(() => {
        if (alive) setState({ status: "error" });
      });
    return () => {
      alive = false;
    };
  }, []);

  return (
    <section className="bg-surface py-14">
      <div className="mx-auto max-w-7xl px-4">
        <div className="mb-5 flex items-end justify-between gap-3">
          <div>
            <p className="mb-2 text-xs font-semibold uppercase tracking-[.2em] text-coral-600 dark:text-coral-500">
              Explore
            </p>
            <h2 className="text-3xl font-semibold tracking-tight sm:text-4xl">Explore stays in motion</h2>
          </div>
          <Link
            href="/explore"
            className="shrink-0 text-sm font-semibold text-brand-600 underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500 dark:text-brand-400"
          >
            See all <span aria-hidden="true">→</span>
          </Link>
        </div>

        {state.status === "loading" ? (
          <StripSkeleton />
        ) : state.status === "error" ? (
          <div className="flex flex-col items-center justify-center gap-2 rounded-card border border-dashed border-border bg-bg px-4 py-12 text-center">
            <Compass aria-hidden="true" className="size-7 text-ink-soft" />
            <p className="text-sm font-medium text-ink">Could not load reels right now.</p>
            <p className="text-sm text-ink-soft">Please try again in a moment.</p>
          </div>
        ) : state.reels.length === 0 ? (
          <div className="flex flex-col items-center justify-center gap-2 rounded-card border border-dashed border-border bg-bg px-4 py-12 text-center">
            <Compass aria-hidden="true" className="size-7 text-ink-soft" />
            <p className="text-sm font-medium text-ink">No reels yet. Check back soon.</p>
          </div>
        ) : (
          <div
            className="flex snap-x snap-mandatory gap-4 overflow-x-auto pb-2 [scrollbar-width:thin]"
            role="list"
            aria-label="Explore stays in motion"
          >
            {state.reels.map((reel) => (
              <div key={reel.id} role="listitem" className="shrink-0 snap-start">
                <ReelTile reel={reel} />
              </div>
            ))}
          </div>
        )}
      </div>
    </section>
  );
}

export default ReelsStrip;
