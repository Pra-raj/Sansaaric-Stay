"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { ArrowUpRight, Heart, MessageCircle, Play, Star, Volume2, VolumeX } from "lucide-react";
import { getSeedMedia } from "@/lib/seed-media";
import { useSaved } from "@/lib/saved-context";
import { useChat } from "@/lib/chat-context";
import type { Hotel } from "@/types";

export function VideoCard({ hotel, active }: { hotel: Hotel; active: boolean }) {
  const media = getSeedMedia(hotel.name);
  const videoRef = useRef<HTMLVideoElement>(null);
  const [muted, setMuted] = useState(true);
  const { isSaved, toggleSaved } = useSaved();
  const { open: openChat } = useChat();
  const saved = isSaved(hotel.id);

  // Only the visible reel plays. Inactive reels pause to save battery and data.
  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;
    if (active) {
      video.play().catch(() => {
        // Autoplay blocked — the user starts it with a tap.
      });
    } else {
      video.pause();
    }
  }, [active]);

  if (!media?.video) return null;

  return (
    <section
      aria-label={`${hotel.name} video`}
      className="relative flex h-[calc(100dvh-4rem)] w-full snap-start snap-always items-end justify-center overflow-hidden bg-brand-950 md:h-[82dvh] md:rounded-card"
    >
      <video
        ref={videoRef}
        src={media.video}
        poster={media.images[0]}
        muted={muted}
        loop
        playsInline
        preload="metadata"
        onClick={(e) => {
          const video = e.currentTarget;
          if (video.paused) void video.play();
          else video.pause();
        }}
        className="absolute inset-0 h-full w-full cursor-pointer object-cover md:rounded-card"
      />

      <button
        type="button"
        onClick={() => setMuted((m) => !m)}
        aria-label={muted ? "Unmute video" : "Mute video"}
        className="absolute left-3 top-3 rounded-full bg-black/40 p-2.5 text-white backdrop-blur transition-transform hover:scale-105"
      >
        {muted ? (
          <VolumeX className="h-4 w-4" aria-hidden="true" />
        ) : (
          <Volume2 className="h-4 w-4" aria-hidden="true" />
        )}
      </button>

      {!active && (
        <span className="pointer-events-none absolute inset-0 flex items-center justify-center">
          <span className="rounded-full bg-black/40 p-4 text-white backdrop-blur">
            <Play className="h-8 w-8" fill="currentColor" aria-hidden="true" />
          </span>
        </span>
      )}

      <div className="absolute right-3 top-1/2 flex -translate-y-1/2 flex-col items-center gap-5 text-white">
        <button
          type="button"
          onClick={() => toggleSaved(hotel.id)}
          aria-label={saved ? "Remove from saved" : "Save this stay"}
          aria-pressed={saved}
          className="flex flex-col items-center gap-1"
        >
          <span className="rounded-full bg-white/15 p-3 backdrop-blur transition-transform hover:scale-105">
            <Heart
              className="h-5 w-5"
              fill={saved ? "currentColor" : "none"}
              aria-hidden="true"
            />
          </span>
          <span className="text-[11px] font-semibold">Save</span>
        </button>
        <button
          type="button"
          onClick={openChat}
          aria-label={`Ask about ${hotel.name}`}
          className="flex flex-col items-center gap-1"
        >
          <span className="rounded-full bg-white/15 p-3 backdrop-blur transition-transform hover:scale-105">
            <MessageCircle className="h-5 w-5" aria-hidden="true" />
          </span>
          <span className="text-[11px] font-semibold">Ask</span>
        </button>
        <Link
          href={`/hotels/${hotel.id}`}
          className="flex flex-col items-center gap-1"
          aria-label={`View ${hotel.name}`}
        >
          <span className="btn-primary rounded-full bg-brand-600 p-3 text-white">
            <ArrowUpRight className="h-5 w-5" aria-hidden="true" />
          </span>
          <span className="text-[11px] font-semibold">Stay</span>
        </Link>
      </div>

      <div className="relative z-10 w-full space-y-2 bg-gradient-to-t from-black/70 to-transparent p-5 pb-[calc(5.5rem+env(safe-area-inset-bottom))] text-white md:pb-5">
        <div className="flex flex-wrap gap-1.5">
          {hotel.tags.slice(0, 2).map((tag) => (
            <span
              key={tag}
              className="rounded-full bg-white/15 px-2.5 py-0.5 text-[11px] backdrop-blur"
            >
              {tag}
            </span>
          ))}
        </div>

        <Link href={`/hotels/${hotel.id}`} className="block text-lg font-bold">
          {hotel.name}
        </Link>

        <p className="flex items-center gap-1.5 text-sm text-white/80">
          <span>{hotel.location}</span>
          {hotel.rating > 0 ? (
            <span className="inline-flex items-center gap-1 font-semibold text-white">
              <Star
                className="h-3.5 w-3.5 text-accent-500"
                fill="currentColor"
                aria-hidden="true"
              />
              <span className="tnum">{hotel.rating.toFixed(1)}</span>
            </span>
          ) : (
            <span className="font-semibold text-white">New</span>
          )}
        </p>
        <p className="tnum text-sm font-semibold">
          From NPR {hotel.startingPrice.toLocaleString()} / night
        </p>
      </div>
    </section>
  );
}
