"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import BookingSearch from "@/components/home/BookingSearch";
import { Reveal } from "@/components/ui/Reveal";
import { getHotelCover, getHotels } from "@/lib/api-client";

type Slide = {
  src: string;
  title: string;
  subtitle: string;
  href: string;
};

const FADE_MS = 1400;
const INTERVAL_MS = 7000;
const REDUCED_INTERVAL_MS = 12000;
const MAX_HOTELS_TO_REQUEST = 8;
const MAX_HOTEL_SLIDES = 6;

function preloadImage(src: string): Promise<string | null> {
  return new Promise((resolve) => {
    const img = new Image();
    img.decoding = "async";
    img.onload = () => resolve(src);
    img.onerror = () => resolve(null);
    img.src = src;
  });
}

function pickHotelsByLocation<T extends { location: string }>(hotels: T[], max: number): T[] {
  const picked: T[] = [];
  const seenLocations = new Set<string>();

  for (const hotel of hotels) {
    const key = hotel.location.split(",")[0].trim().toLowerCase();
    if (!key || seenLocations.has(key)) continue;
    picked.push(hotel);
    seenLocations.add(key);
    if (picked.length >= max) return picked;
  }

  for (const hotel of hotels) {
    if (picked.includes(hotel)) continue;
    picked.push(hotel);
    if (picked.length >= max) break;
  }

  return picked;
}

function HeroSlideShow() {
  const [slides, setSlides] = useState<Slide[]>([]);
  const [active, setActive] = useState(0);
  const [visible, setVisible] = useState(0);
  const [incoming, setIncoming] = useState<number | null>(null);
  const [firstReady, setFirstReady] = useState(false);
  const [paused, setPaused] = useState(false);
  const [tabHidden, setTabHidden] = useState(false);
  const [reducedMotion, setReducedMotion] = useState(false);

  const loadedSrcs = useRef(new Set<string>());
  const failedSrcs = useRef(new Set<string>());
  const transitionTimer = useRef<number | null>(null);
  const hoverRef = useRef(false);
  const focusRef = useRef(false);

  const hasSlides = slides.length > 0;
  const activeSlide = hasSlides ? slides[active] : null;

  const updatePaused = useCallback(() => {
    setPaused(hoverRef.current || focusRef.current);
  }, []);

  useEffect(() => {
    const media = window.matchMedia("(prefers-reduced-motion: reduce)");
    const sync = () => setReducedMotion(media.matches);
    sync();
    media.addEventListener("change", sync);
    return () => media.removeEventListener("change", sync);
  }, []);

  useEffect(() => {
    const onVisibility = () => setTabHidden(document.visibilityState === "hidden");
    onVisibility();
    document.addEventListener("visibilitychange", onVisibility);
    return () => document.removeEventListener("visibilitychange", onVisibility);
  }, []);

  useEffect(() => {
    let alive = true;

    async function loadSlides() {
      try {
        const hotels = await getHotels();
        if (!alive) return;

        const candidates = pickHotelsByLocation(hotels, MAX_HOTELS_TO_REQUEST);
        const resolved: Slide[] = [];

        for (const hotel of candidates) {
          if (!alive) return;
          try {
            const cover = await getHotelCover(hotel.id);
            if (!alive) return;
            if (!cover) continue;
            if (resolved.some((s) => s.src === cover)) continue;
            resolved.push({
              src: cover,
              title: hotel.name,
              subtitle: hotel.location.split(",")[0].trim() || hotel.location,
              href: `/hotels/${hotel.id}`,
            });
            if (resolved.length >= MAX_HOTEL_SLIDES) break;
          } catch {
            // Skip hotels whose cover cannot be resolved.
          }
        }

        if (!alive || resolved.length === 0) return;

        const firstSrc = await preloadImage(resolved[0].src);
        if (!alive || !firstSrc) return;

        loadedSrcs.current.add(firstSrc);
        setSlides(resolved);
        setActive(0);
        setVisible(0);
        setIncoming(null);
        setFirstReady(true);
      } catch {
        // Keep the illustrated fallback when hotel slides cannot be loaded.
      }
    }

    void loadSlides();
    return () => {
      alive = false;
    };
  }, []);

  const ensureLoaded = useCallback(async (src: string) => {
    if (loadedSrcs.current.has(src)) return true;
    if (failedSrcs.current.has(src)) return false;
    const loaded = await preloadImage(src);
    if (loaded) {
      loadedSrcs.current.add(src);
      return true;
    }
    failedSrcs.current.add(src);
    return false;
  }, []);

  const goTo = useCallback(
    async (nextIndex: number) => {
      if (!hasSlides) return;
      const bounded = ((nextIndex % slides.length) + slides.length) % slides.length;
      if (bounded === active || incoming !== null) return;
      const next = slides[bounded];
      const ok = await ensureLoaded(next.src);
      if (!ok) return;

      if (reducedMotion) {
        setActive(bounded);
        setVisible(bounded);
        setIncoming(null);
        return;
      }

      setIncoming(bounded);
      if (transitionTimer.current) window.clearTimeout(transitionTimer.current);
      transitionTimer.current = window.setTimeout(() => {
        setVisible(bounded);
        setActive(bounded);
        setIncoming(null);
        transitionTimer.current = null;
      }, FADE_MS);
    },
    [active, ensureLoaded, hasSlides, incoming, reducedMotion, slides],
  );

  useEffect(() => {
    return () => {
      if (transitionTimer.current) window.clearTimeout(transitionTimer.current);
    };
  }, []);

  useEffect(() => {
    if (!firstReady || slides.length < 2) return;
    const nextIndex = (active + 1) % slides.length;
    void ensureLoaded(slides[nextIndex].src);
  }, [active, ensureLoaded, firstReady, slides]);

  useEffect(() => {
    if (!firstReady || slides.length < 2 || paused || tabHidden) return;
    const delay = reducedMotion ? REDUCED_INTERVAL_MS : INTERVAL_MS;
    const timer = window.setTimeout(() => {
      void goTo(active + 1);
    }, delay);
    return () => window.clearTimeout(timer);
  }, [active, firstReady, goTo, paused, reducedMotion, slides.length, tabHidden]);

  const renderedIndexes = useMemo(() => {
    if (!firstReady || !hasSlides) return [] as number[];
    if (incoming === null || incoming === visible) return [visible];
    return [visible, incoming];
  }, [firstReady, hasSlides, incoming, visible]);

  const caption = activeSlide && firstReady ? activeSlide : null;

  return (
    <section
      className="relative isolate flex min-h-[560px] w-full items-center justify-center overflow-hidden bg-gradient-to-b from-brand-700 via-brand-600 to-brand-500 px-4 py-12 text-on-overlay md:min-h-[600px] lg:min-h-[480px] lg:px-0 lg:py-0"
      onMouseEnter={() => {
        hoverRef.current = true;
        updatePaused();
      }}
      onMouseLeave={() => {
        hoverRef.current = false;
        updatePaused();
      }}
      onFocusCapture={() => {
        focusRef.current = true;
        updatePaused();
      }}
      onBlurCapture={(e) => {
        const next = e.relatedTarget as Node | null;
        if (next && e.currentTarget.contains(next)) return;
        focusRef.current = false;
        updatePaused();
      }}
    >
      <div
        aria-hidden="true"
        className="motion-float pointer-events-none absolute -right-24 top-10 size-72 rounded-full bg-sky-500/25 blur-3xl"
      />
      <div
        aria-hidden="true"
        className="motion-float pointer-events-none absolute -left-20 bottom-0 size-64 rounded-full bg-accent-400/20 blur-3xl"
        style={{ animationDelay: "-3s" }}
      />

      <div aria-hidden="true" className="absolute inset-0">
        {renderedIndexes.map((index) => {
          const slide = slides[index];
          const isTop = incoming !== null ? index === incoming : index === visible;
          const isVisible = incoming !== null ? index === incoming : index === visible;
          return (
            <div
              key={`${slide.src}-${index === visible ? "visible" : "incoming"}`}
              className="hero-photo-slide absolute inset-0"
              data-visible={isVisible ? "true" : "false"}
              data-top={isTop ? "true" : "false"}
              style={{ opacity: isVisible ? 1 : 0, zIndex: isTop ? 1 : 0 }}
            >
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={slide.src}
                alt=""
                decoding="async"
                loading={index === 0 && visible === 0 && incoming === null ? "eager" : "lazy"}
                fetchPriority={index === 0 && visible === 0 && incoming === null ? "high" : "auto"}
                className="hero-photo-img h-full w-full object-cover"
                data-animate={isTop && firstReady ? "true" : "false"}
              />
            </div>
          );
        })}
      </div>

      <div
        aria-hidden="true"
        className="absolute inset-0 bg-gradient-to-t from-overlay/80 via-overlay/45 to-overlay/30"
      />
      <div
        aria-hidden="true"
        className="absolute inset-x-0 bottom-0 h-40 bg-gradient-to-t from-overlay/70 to-transparent"
      />

      <div className="relative z-10 mx-auto w-full max-w-3xl px-6 text-center">
        <Reveal>
          <h1 className="text-3xl font-bold md:text-4xl">
            Find your next stay in Nepal
          </h1>
        </Reveal>
        <Reveal delay={140}>
          <BookingSearch />
        </Reveal>
      </div>

      {caption && (
        <div className="absolute bottom-12 left-4 z-10 max-w-[calc(100%-2rem)] sm:bottom-14 sm:left-6">
          <Link
            href={caption.href}
            className="inline-flex max-w-full items-center gap-1 rounded-full bg-overlay/35 px-3 py-1.5 text-xs text-on-overlay/95 backdrop-blur-sm transition-colors hover:bg-overlay/50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-on-overlay"
          >
            <span className="truncate font-medium">{caption.title}</span>
            <span aria-hidden="true" className="text-on-overlay/70">
              ·
            </span>
            <span className="truncate text-on-overlay/85">{caption.subtitle}</span>
          </Link>
        </div>
      )}

      {slides.length > 0 && (
        <div className="absolute bottom-3 left-1/2 z-10 flex -translate-x-1/2 items-center">
          {slides.map((slide, n) => (
            <button
              key={`${slide.href}-${slide.src}`}
              type="button"
              onClick={() => {
                void goTo(n);
              }}
              aria-label={`Show slide ${n + 1}`}
              aria-current={n === active}
              className="motion-press flex h-6 items-center justify-center px-1"
            >
              <span
                className={`block h-2 w-4 rounded-full transition-[background-color,transform] duration-300 ease-[var(--ease-out-expo)] motion-reduce:transition-none ${
                  n === active ? "scale-100 bg-on-overlay" : "scale-50 bg-on-overlay/40"
                }`}
              />
            </button>
          ))}
        </div>
      )}
    </section>
  );
}

export default HeroSlideShow;
