"use client";

import { useAuth } from "@/lib/auth-context";
import { Hotel } from "@/types";
import { useEffect, useState } from "react";
import { AccountSidebar } from "./AccountSidebar";
import RecommendationCard from "../search/RecommendationCard";
import { useSaved } from "@/lib/saved-context";
import { getHotels } from "@/lib/api-client";
import { Skeleton } from "../ui/Skeleton";
import { LoginGate } from "./LoginGate";

export function SavedView() {
  const { isLoggedIn, user } = useAuth();
  const { savedIds } = useSaved();
  const [hotels, setHotels] = useState<Hotel[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    if (!isLoggedIn) return;
    let cancelled = false;
    getHotels().then((result) => {
      if (!cancelled) {
        setHotels(result);
        setLoading(false);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [isLoggedIn]);

  if (!isLoggedIn || !user) {
    return <LoginGate icon="heart" title="Log in to view saved stays" />;
  }

  const savedHotels = hotels.filter((h) => savedIds.includes(h.id));

  return (
    <div className="mx-auto max-w-7xl px-4 py-8">
      <div className="grid grid-cols-1 gap-8 md:grid-cols-[220px_1fr]">
        <AccountSidebar user={user} />
        <div className="min-w-0">
          <h1 className="mb-4 text-2xl font-bold tracking-tight md:text-3xl">
            Saved stays
          </h1>
          {loading ? (
            <div className="grid grid-cols-1 gap-5 sm:grid-cols-2">
              <Skeleton className="h-56 rounded-card" />
              <Skeleton className="h-56 rounded-card" />
            </div>
          ) : savedHotels.length > 0 ? (
            <div className="grid grid-cols-1 gap-5 sm:grid-cols-2">
              {savedHotels.map((hotel) => (
                <RecommendationCard key={hotel.id} hotel={hotel} />
              ))}
            </div>
          ) : (
            <div className="rounded-card bg-surface/60 px-6 py-12 text-center text-sm leading-relaxed text-ink-soft">
              Nothing saved yet. Start exploring and save your favorite stays
              to view them here.
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
