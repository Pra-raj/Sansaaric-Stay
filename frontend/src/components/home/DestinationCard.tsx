"use client";

import { useState } from "react";
import Link from "next/link";
import { ArrowUpRight } from "lucide-react";
import type { Destination } from "@/types";
import { getDestinationImage } from "@/lib/seed-media";
import { isMockAllowed } from "@/lib/admin-security";

const GRADIENTS = [
  "from-emerald-500 to-teal-700",
  "from-sky-500 to-indigo-700",
  "from-amber-500 to-rose-600",
  "from-lime-500 to-green-700",
];

export default function DestinationCard({ destination }: { destination: Destination }) {
  const photo = isMockAllowed() ? getDestinationImage(destination.name) : null;
  const [failed, setFailed] = useState(false);
  const gradient = GRADIENTS[destination.name.length % GRADIENTS.length];

  return (
    <Link
      href={`/search?location=${encodeURIComponent(destination.name)}`}
      className="motion-lift group block overflow-hidden rounded-card border border-border bg-surface shadow-sm ring-1 ring-overlay/[0.05]"
    >
      {photo && !failed ? (
        <div className="h-50 overflow-hidden">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={photo}
            alt={destination.name}
            loading="lazy"
            decoding="async"
            onError={() => setFailed(true)}
            className="h-full w-full object-cover"
          />
        </div>
      ) : (
        <div
          className={`flex h-50 items-center justify-center bg-gradient-to-br ${gradient} text-2xl font-semibold text-on-overlay`}
        >
          {destination.name}
        </div>
      )}
      <div className="p-3">
        <h3 className="flex items-center gap-1 font-semibold text-ink transition-colors group-hover:text-brand-600">
          {destination.name}
          <ArrowUpRight
            aria-hidden="true"
            className="size-4 shrink-0 text-brand-600 transition-transform duration-300 ease-[var(--ease-out-expo)] group-hover:translate-x-1 motion-reduce:transition-none"
          />
        </h3>
        <p className="text-xs text-ink-soft">
          {destination.hotelCount} {destination.hotelCount === 1 ? "stay" : "stays"}
        </p>
      </div>
    </Link>
  );
}
