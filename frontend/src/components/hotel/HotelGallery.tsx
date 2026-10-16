"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { ChevronLeft, ChevronRight, Play, X } from "lucide-react";
import type { HotelMedia } from "@/lib/seed-media";

type Item = { kind: "image" | "video"; src: string };

export function HotelGallery({ media, name }: { media: HotelMedia; name: string }) {
  const items: Item[] = [
    ...media.images.map((src) => ({ kind: "image" as const, src })),
    ...(media.video ? [{ kind: "video" as const, src: media.video }] : []),
  ];
  const [active, setActive] = useState(0);
  const [lightbox, setLightbox] = useState(false);
  const stageRef = useRef<HTMLButtonElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  const wasOpen = useRef(false);
  const current = items[active];

  const step = useCallback(
    (dir: 1 | -1) =>
      setActive((a) => (a + dir + items.length) % items.length),
    [items.length],
  );

  // Lightbox: focus the close button on open, return focus on close,
  // lock page scroll while open, Esc dismisses, arrows step through.
  useEffect(() => {
    if (!lightbox) {
      if (wasOpen.current) stageRef.current?.focus();
      wasOpen.current = false;
      return;
    }
    wasOpen.current = true;
    closeRef.current?.focus();
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape") setLightbox(false);
      if (e.key === "ArrowRight") step(1);
      if (e.key === "ArrowLeft") step(-1);
    }
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.body.style.overflow = prev;
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [lightbox, step]);

  return (
    <div className="space-y-3">
      <div className="neo-raised overflow-hidden rounded-card p-2">
        {current.kind === "video" ? (
          <video
            key={current.src}
            src={current.src}
            controls
            autoPlay
            muted
            loop
            playsInline
            className="aspect-video h-full w-full rounded-[14px] bg-brand-950 object-cover"
          />
        ) : (
          <button
            ref={stageRef}
            type="button"
            onClick={() => setLightbox(true)}
            aria-label={`Open photo viewer for ${name}`}
            className="block aspect-video w-full cursor-zoom-in overflow-hidden rounded-[14px]"
          >
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={current.src}
              alt={name}
              className="h-full w-full object-cover transition-transform duration-300 hover:scale-[1.02]"
            />
          </button>
        )}
      </div>
      <div className="flex gap-2 overflow-x-auto pb-1">
        {items.map((item, i) => (
          <button
            key={item.src}
            onClick={() => setActive(i)}
            aria-label={item.kind === "video" ? "Play video" : `Photo ${i + 1}`}
            aria-pressed={i === active}
            className={`relative h-16 w-24 shrink-0 overflow-hidden rounded-field transition-all ${
              i === active
                ? "shadow-[0_0_0_2px_var(--color-brand-600)]"
                : "neo-sm neo-pressable opacity-80 hover:opacity-100"
            }`}
          >
            {item.kind === "video" ? (
              <span className="flex h-full w-full flex-col items-center justify-center gap-0.5 bg-brand-950 text-white">
                <Play className="h-4 w-4" fill="currentColor" aria-hidden="true" />
                <span className="text-[10px] font-semibold">Video</span>
              </span>
            ) : (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={item.src} alt="" className="h-full w-full object-cover" />
            )}
          </button>
        ))}
      </div>

      {lightbox && current.kind === "image" && (
        <div
          className="fixed inset-0 z-[60] flex items-center justify-center bg-brand-950/85 p-4"
          onClick={() => setLightbox(false)}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-label={`Photo viewer for ${name}`}
            onClick={(e) => e.stopPropagation()}
            className="relative w-full max-w-4xl"
          >
            <div className="overflow-hidden rounded-card">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={current.src}
                alt={`${name}, photo ${active + 1} of ${items.length}`}
                className="max-h-[80dvh] w-full object-contain bg-brand-950"
              />
            </div>
            <button
              ref={closeRef}
              type="button"
              onClick={() => setLightbox(false)}
              aria-label="Close photo viewer"
              className="absolute -top-2 right-2 rounded-full bg-white/90 p-2 text-ink shadow-lg transition-transform hover:scale-105"
            >
              <X className="h-5 w-5" aria-hidden="true" />
            </button>
            {items.length > 1 && (
              <>
                <button
                  type="button"
                  onClick={() => step(-1)}
                  aria-label="Previous photo"
                  className="absolute left-2 top-1/2 -translate-y-1/2 rounded-full bg-white/90 p-2 text-ink shadow-lg transition-transform hover:scale-105"
                >
                  <ChevronLeft className="h-5 w-5" aria-hidden="true" />
                </button>
                <button
                  type="button"
                  onClick={() => step(1)}
                  aria-label="Next photo"
                  className="absolute right-2 top-1/2 -translate-y-1/2 rounded-full bg-white/90 p-2 text-ink shadow-lg transition-transform hover:scale-105"
                >
                  <ChevronRight className="h-5 w-5" aria-hidden="true" />
                </button>
              </>
            )}
            <p className="tnum mt-2 text-center text-sm text-white/80">
              {active + 1} of {items.length}
            </p>
          </div>
        </div>
      )}
    </div>
  );
}
