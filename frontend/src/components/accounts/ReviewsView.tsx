"use client";

import { useState } from "react";
import { Star } from "lucide-react";
import { AccountSidebar } from "./AccountSidebar";
import { useAuth } from "@/lib/auth-context";
import { dummyReviews } from "@/lib/placeholder-data";
import type { Review } from "@/types";
import { LoginGate } from "./LoginGate";

function StarRow({ rating }: { rating: number }) {
  return (
    <div className="flex gap-0.5" role="img" aria-label={`Rated ${rating} out of 5`}>
      {[1, 2, 3, 4, 5].map((n) => (
        <Star
          key={n}
          aria-hidden="true"
          className={`h-4 w-4 ${n <= rating ? "text-accent-500" : "text-ink/20"}`}
          fill="currentColor"
        />
      ))}
    </div>
  );
}

export function ReviewsView() {
  const { isLoggedIn, user } = useAuth();
  const [reviews] = useState<Review[]>(dummyReviews);

  if (!isLoggedIn || !user) {
    return <LoginGate icon="star" title="Log in to view your reviews" />;
  }

  const average =
    reviews.length > 0
      ? reviews.reduce((sum, r) => sum + r.rating, 0) / reviews.length
      : 0;

  return (
    <div className="mx-auto max-w-7xl px-4 py-8">
      <div className="grid grid-cols-1 gap-8 md:grid-cols-[220px_1fr]">
        <AccountSidebar user={user} />
        <div className="min-w-0">
          <h1 className="mb-4 text-2xl font-bold tracking-tight md:text-3xl">
            My reviews
          </h1>

          <div className="neo-raised mb-6 flex items-center gap-4 rounded-card p-5">
            <span className="tnum text-4xl font-bold">
              {average ? average.toFixed(1) : "—"}
            </span>
            <div>
              <StarRow rating={Math.round(average)} />
              <p className="tnum mt-1 text-sm text-ink-soft">
                {reviews.length} review{reviews.length === 1 ? "" : "s"}
              </p>
            </div>
          </div>

          {reviews.length === 0 ? (
            <div className="rounded-card bg-surface/60 px-6 py-12 text-center text-sm text-ink-soft">
              You haven&apos;t written any reviews yet.
            </div>
          ) : (
            <div className="space-y-4">
              {reviews.map((review) => (
                <div key={review.id} className="neo-raised rounded-card p-5">
                  <div className="flex items-center justify-between gap-2">
                    <StarRow rating={review.rating} />
                    <span className="tnum text-xs text-ink-soft">
                      {review.id.toUpperCase()}
                    </span>
                  </div>
                  <p className="mt-3 text-sm leading-relaxed">
                    {review.comment}
                  </p>
                  <p className="mt-2 text-xs text-ink-soft">
                    Reviewed by {review.authorName}
                  </p>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
