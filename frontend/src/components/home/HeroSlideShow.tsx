"use client";

import { useRef, useState } from "react";
import BookingSearch from "@/components/home/BookingSearch";

// Sample hero videos (public/seed/hero/1.mp4 ...). Replace with real ones, same names.
// If a video is missing the hero shows the green gradient.
const SLIDES = ["/seed/hero/1.mp4", "/seed/hero/2.mp4", "/seed/hero/3.mp4"];

function HeroSlideShow() {
  const [active, setActive] = useState(0);
  const [failed, setFailed] = useState(false);
  const videoRef = useRef<HTMLVideoElement>(null);

  return (
    <section className="relative flex min-h-[560px] w-full items-center justify-center overflow-hidden bg-gradient-to-b from-brand-800 via-brand-600 to-brand-500 px-4 py-14 text-white md:min-h-[600px]">
      {!failed && (
        <video
          key={SLIDES[active]}
          ref={videoRef}
          src={SLIDES[active]}
          autoPlay
          muted
          playsInline
          onEnded={() => setActive((a) => (a + 1) % SLIDES.length)}
          onError={() => setFailed(true)}
          className="absolute inset-0 h-full w-full object-cover"
        />
      )}
      {/* Green-tinted scrim so the photo reads as part of the theme. */}
      <div
        className="absolute inset-0 bg-gradient-to-b from-brand-950/80 via-brand-950/35 to-brand-950/60"
        aria-hidden="true"
      />
      <div className="reveal relative mx-auto w-full max-w-3xl px-2 text-center sm:px-6">
        <h1 className="text-balance text-4xl font-bold leading-none tracking-tight md:text-6xl">
          Find your next stay in Nepal
        </h1>
        <p className="mx-auto mt-4 max-w-[52ch] text-balance text-base leading-relaxed text-white/85">
          Small hotels, homestays and resorts across Nepal, ready to book in
          minutes.
        </p>
        <BookingSearch />
      </div>
      <div className="absolute bottom-5 left-1/2 flex -translate-x-1/2 gap-2">
        {SLIDES.map((_, n) => (
          <button
            key={n}
            onClick={() => setActive(n)}
            aria-label={`Show video ${n + 1}`}
            className={`h-2 rounded-full transition-all ${
              n === active ? "w-6 bg-white" : "w-2 bg-white/40 hover:bg-white/70"
            }`}
          />
        ))}
      </div>
    </section>
  );
}

export default HeroSlideShow;
