"use client";

import { useEffect, useRef, useState } from "react";
import { VideoCard } from "./VideoCard";
import type { Hotel } from "@/types";

export function VideoFeed({ hotels }: { hotels: Hotel[] }) {
  const rootRef = useRef<HTMLDivElement>(null);
  const [activeId, setActiveId] = useState<string | null>(
    hotels[0]?.id ?? null,
  );

  useEffect(() => {
    const root = rootRef.current;
    if (!root) return;
    const sections = root.querySelectorAll<HTMLElement>("section[data-reel]");
    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting) {
            setActiveId(entry.target.getAttribute("data-reel"));
          }
        }
      },
      { root, threshold: 0.6 },
    );
    sections.forEach((s) => observer.observe(s));
    return () => observer.disconnect();
  }, []);

  return (
    <div
      ref={rootRef}
      className="h-[calc(100dvh-4rem)] snap-y snap-mandatory overflow-y-scroll md:mx-auto md:h-auto md:max-w-[420px] md:snap-none md:space-y-6 md:overflow-visible md:py-8"
    >
      {hotels.map((hotel) => (
        <div key={hotel.id} data-reel={hotel.id} className="snap-start snap-always">
          <VideoCard hotel={hotel} active={activeId === hotel.id} />
        </div>
      ))}
    </div>
  );
}
