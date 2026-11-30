"use client";

import { useEffect, useState } from "react";
import DestinationCard from "@/components/home/DestinationCard";
import { Reveal, RevealList } from "@/components/ui/Reveal";
import { getDestinations } from "@/lib/api-client";
import type { Destination as DestinationType } from "@/types";

export default function Destination() {
  // Real counts from the backend (published hotels only). No fake numbers.
  const [destinations, setDestinations] = useState<DestinationType[] | null>(null);

  useEffect(() => {
    let alive = true;
    getDestinations()
      .then((d) => alive && setDestinations(d))
      .catch(() => alive && setDestinations([]));
    return () => {
      alive = false;
    };
  }, []);

  if (destinations && destinations.length === 0) return null;

  return (
    <section className="relative isolate overflow-hidden bg-brand-50 py-14">
      <div
        aria-hidden="true"
        className="motion-float pointer-events-none absolute right-10 top-8 size-56 rounded-full bg-coral-500/10 blur-3xl"
      />
      <div className="relative mx-auto max-w-7xl px-4">
        <Reveal className="mb-4">
          <p className="mb-3 text-xs font-semibold uppercase tracking-[.2em] text-coral-600 dark:text-coral-500">
            Go somewhere new
          </p>
          <h3 className="text-4xl font-semibold tracking-tight sm:text-5xl">
            Top Destinations
          </h3>
        </Reveal>
        <RevealList className="mt-10 grid grid-cols-2 gap-4 sm:grid-cols-4">
          {destinations
            ? destinations.map((d) => <DestinationCard key={d.id} destination={d} />)
            : [0, 1, 2, 3].map((n) => (
                <div
                  key={n}
                  className="h-64 animate-pulse rounded-card border border-border bg-surface"
                />
              ))}
        </RevealList>
      </div>
    </section>
  );
}
