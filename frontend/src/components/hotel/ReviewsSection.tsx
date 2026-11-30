"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { Star } from "lucide-react";
import { useAuth } from "@/lib/auth-context";
import { deleteMyReview, getMyReviews } from "@/lib/api-client";
import { notifyReviewsChanged } from "@/lib/review-utils";
import type { Review } from "@/types";

type SortKey = "newest" | "highest" | "lowest";

const SORT_OPTIONS: { value: SortKey; label: string }[] = [
  { value: "newest", label: "Newest" },
  { value: "highest", label: "Highest rated" },
  { value: "lowest", label: "Lowest rated" },
];

const STARS = [5, 4, 3, 2, 1] as const;
const PAGE_SIZE = 5;
/** Comments longer than this get a "Read more" toggle (roughly 4 lines). */
const CLAMP_LENGTH = 220;

function timeOf(review: Review): number {
  return review.createdAt ? Date.parse(review.createdAt) : NaN;
}

/** "3 days ago", "2 months ago"; a short date when the timestamp is missing. */
function relativeDate(iso?: string): string {
  if (!iso) return "";
  const then = Date.parse(iso);
  if (!Number.isFinite(then)) return "";

  const minutes = Math.round((Date.now() - then) / 60_000);
  if (minutes < 1) return "Just now";
  if (minutes < 60) return `${minutes} minute${minutes === 1 ? "" : "s"} ago`;

  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours} hour${hours === 1 ? "" : "s"} ago`;

  const days = Math.round(hours / 24);
  if (days < 30) return `${days} day${days === 1 ? "" : "s"} ago`;

  const months = Math.round(days / 30);
  if (months < 12) return `${months} month${months === 1 ? "" : "s"} ago`;

  const years = Math.round(months / 12);
  if (years < 5) return `${years} year${years === 1 ? "" : "s"} ago`;

  return new Date(then).toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
  });
}

/** Five stars with a fractional gold fill. */
function Stars({ value, className = "" }: { value: number; className?: string }) {
  const pct = (Math.max(0, Math.min(5, value)) / 5) * 100;
  const row = (filled: boolean) => (
    <span className="flex gap-0.5" aria-hidden>
      {[1, 2, 3, 4, 5].map((n) => (
        <Star
          key={n}
          className={`size-4 shrink-0 ${filled ? "text-accent-500" : "text-ink/20"}`}
          fill={filled ? "currentColor" : "none"}
          strokeWidth={1.5}
        />
      ))}
    </span>
  );

  return (
    <span
      role="img"
      aria-label={`${value.toFixed(1)} out of 5 stars`}
      className={`relative inline-flex ${className}`}
    >
      {row(false)}
      <span
        className="absolute inset-y-0 left-0 overflow-hidden"
        style={{ width: `${pct}%` }}
      >
        {row(true)}
      </span>
    </span>
  );
}

/**
 * Google Play style "Ratings and reviews": summary + distribution bars on top,
 * then a filterable, sortable list. Only the data the backend actually exposes
 * is shown (no reviewer names, no helpful votes).
 */
export function ReviewsSection({ reviews, rating }: { reviews: Review[]; rating: number }) {
  const [filter, setFilter] = useState<number | null>(null);
  const [sort, setSort] = useState<SortKey>("newest");
  const [shown, setShown] = useState(PAGE_SIZE);
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const [barsReady, setBarsReady] = useState(false);
  const { status } = useAuth();

  // Track deletions locally so the summary and bars update without a reload.
  const [removedIds, setRemovedIds] = useState<Set<string>>(() => new Set());
  const [myReviewIds, setMyReviewIds] = useState<string[]>([]);
  const [confirmId, setConfirmId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [removingId, setRemovingId] = useState<string | null>(null);
  const [deleteError, setDeleteError] = useState("");
  const removalTimer = useRef<number | null>(null);

  // Only the logged-in guest's own review ids are loaded, once per session.
  useEffect(() => {
    if (status !== "authenticated") return;
    let alive = true;
    getMyReviews()
      .then((rows) => {
        if (alive) setMyReviewIds(rows.map((row) => row.id));
      })
      .catch(() => {
        if (alive) setMyReviewIds([]);
      });
    return () => {
      alive = false;
    };
  }, [status]);

  useEffect(() => {
    return () => {
      if (removalTimer.current !== null) window.clearTimeout(removalTimer.current);
    };
  }, []);

  const allReviews = useMemo(
    () => reviews.filter((review) => !removedIds.has(review.id)),
    [reviews, removedIds],
  );
  const myIds = useMemo(
    () => (status === "authenticated" ? new Set(myReviewIds) : new Set<string>()),
    [status, myReviewIds],
  );

  async function handleDelete(id: string) {
    setDeletingId(id);
    setDeleteError("");
    try {
      await deleteMyReview(id);
      setDeletingId(null);
      setConfirmId(null);
      setRemovingId(id);
      notifyReviewsChanged();
      removalTimer.current = window.setTimeout(() => {
        setRemovedIds((prev) => new Set(prev).add(id));
        setRemovingId(null);
        removalTimer.current = null;
      }, 220);
    } catch (err) {
      setDeletingId(null);
      setDeleteError(
        err instanceof Error ? err.message : "Could not delete your review. Please try again.",
      );
    }
  }

  // Bars grow from 0 once on mount (reduced-motion users see them instantly).
  useEffect(() => {
    const handle = window.setTimeout(() => setBarsReady(true), 60);
    return () => window.clearTimeout(handle);
  }, []);

  const average = useMemo(() => {
    if (allReviews.length === 0) return 0;
    return allReviews.reduce((sum, review) => sum + review.rating, 0) / allReviews.length;
  }, [allReviews]);

  const counts = useMemo(() => {
    const map = new Map<number, number>();
    for (const star of STARS) map.set(star, 0);
    for (const review of allReviews) {
      const star = Math.round(review.rating);
      if (map.has(star)) map.set(star, (map.get(star) ?? 0) + 1);
    }
    return map;
  }, [allReviews]);

  const visible = useMemo(() => {
    const list =
      filter === null ? allReviews : allReviews.filter((r) => Math.round(r.rating) === filter);
    const sorted = [...list];
    sorted.sort((a, b) => {
      if (sort === "highest" || sort === "lowest") {
        const diff = a.rating - b.rating;
        if (diff !== 0) return sort === "highest" ? -diff : diff;
      }
      const aTime = timeOf(a);
      const bTime = timeOf(b);
      const aValid = Number.isFinite(aTime);
      const bValid = Number.isFinite(bTime);
      if (aValid && bValid && aTime !== bTime) return bTime - aTime;
      if (aValid !== bValid) return aValid ? -1 : 1;
      return 0;
    });
    return sorted;
  }, [allReviews, filter, sort]);

  const page = visible.slice(0, shown);

  function toggleFilter(star: number) {
    setFilter((current) => (current === star ? null : star));
    setShown(PAGE_SIZE);
  }

  function toggleExpanded(id: string) {
    setExpanded((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  return (
    <div
      role="region"
      aria-label={`Ratings and reviews — ${allReviews.length} guest reviews, hotel rating ${rating.toFixed(1)} out of 5`}
      className="space-y-6"
    >
      <div className="grid gap-6 sm:grid-cols-[minmax(0,180px)_1fr] sm:gap-8">
        <div className="flex flex-col items-center justify-center rounded-card border border-border bg-surface p-4 text-center shadow-sm sm:items-start sm:text-left">
          <p className="text-5xl font-semibold tracking-tight tabular-nums">
            {allReviews.length === 0 ? "—" : average.toFixed(1)}
          </p>
          <Stars value={average} className="mt-2" />
          <p className="mt-2 text-xs text-ink-soft">
            {allReviews.length} {allReviews.length === 1 ? "review" : "reviews"}
          </p>
        </div>

        <div className="space-y-1">
          {STARS.map((star) => {
            const count = counts.get(star) ?? 0;
            const pct = allReviews.length === 0 ? 0 : (count / allReviews.length) * 100;
            const active = filter === star;
            return (
              <button
                key={star}
                type="button"
                onClick={() => toggleFilter(star)}
                aria-pressed={active}
                aria-label={`${star} star${star === 1 ? "" : "s"}, ${count} ${
                  count === 1 ? "review" : "reviews"
                }${active ? ", filter active" : ""}`}
                className={`flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left transition-colors ${
                  active ? "bg-brand-50 dark:bg-brand-500/10" : "hover:bg-bg"
                }`}
              >
                <span className="w-7 shrink-0 text-xs font-medium text-ink-soft">{star}★</span>
                <span className="h-2 min-w-0 flex-1 overflow-hidden rounded-full bg-ink/10">
                  <span
                    className="block h-full rounded-full bg-accent-500 transition-[width] duration-700 ease-out motion-reduce:transition-none"
                    style={{ width: barsReady ? `${pct}%` : "0%" }}
                  />
                </span>
                <span className="w-8 shrink-0 text-right text-xs tabular-nums text-ink-soft">
                  {count}
                </span>
              </button>
            );
          })}
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-3">
        {filter !== null && (
          <button
            type="button"
            onClick={() => {
              setFilter(null);
              setShown(PAGE_SIZE);
            }}
            className="inline-flex items-center gap-1.5 rounded-full bg-brand-50 px-3 py-1.5 text-xs font-semibold text-brand-600 hover:bg-brand-100 dark:bg-brand-500/15 dark:text-brand-100"
          >
            Clear filter: {filter}★ <span aria-hidden>×</span>
          </button>
        )}
        <label className="ml-auto flex items-center gap-2 text-xs text-ink-soft">
          Sort
          <select
            value={sort}
            onChange={(e) => {
              setSort(e.target.value as SortKey);
              setShown(PAGE_SIZE);
            }}
            className="rounded-lg border border-border bg-surface px-2.5 py-1.5 text-sm text-ink outline-none focus:border-brand-500"
          >
            {SORT_OPTIONS.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </select>
        </label>
      </div>

      {deleteError && (
        <p role="alert" className="text-xs font-medium text-red-600 dark:text-red-400">
          {deleteError}
        </p>
      )}

      {allReviews.length === 0 ? (
        <p className="rounded-card border border-dashed border-border py-10 text-center text-sm text-ink-soft">
          No reviews yet. Reviews appear after guests finish their stay.
        </p>
      ) : page.length === 0 ? (
        <p className="rounded-card border border-dashed border-border py-10 text-center text-sm text-ink-soft">
          No {filter}★ reviews yet. Clear the filter to see all reviews.
        </p>
      ) : (
        <ul className="space-y-3">
          {page.map((review, i) => {
            const long = review.comment.length > CLAMP_LENGTH;
            const isOpen = expanded.has(review.id);
            return (
              <li
                key={review.id}
                className={`anim-fade-in rounded-card border border-border bg-surface p-4 shadow-sm transition-opacity duration-200 motion-reduce:transition-none ${
                  removingId === review.id ? "opacity-0" : "opacity-100"
                }`}
                style={{ animationDelay: `${Math.min(i, 4) * 60}ms`, animationFillMode: "backwards" }}
              >
                <div className="flex items-start gap-3">
                  <span
                    aria-hidden
                    className="flex size-9 shrink-0 items-center justify-center rounded-full bg-brand-50 text-sm font-semibold text-brand-600 dark:bg-brand-500/15 dark:text-brand-100"
                  >
                    G
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                      <span className="text-sm font-semibold">Guest</span>
                      {review.createdAt && (
                        <time
                          dateTime={review.createdAt}
                          className="text-xs text-ink-soft"
                        >
                          {relativeDate(review.createdAt)}
                        </time>
                      )}
                    </div>
                    <div className="mt-1">
                      <Stars value={review.rating} />
                    </div>
                    {review.comment ? (
                      <>
                        <p
                          className={`mt-2 whitespace-pre-line break-words text-sm leading-relaxed text-ink-soft ${
                            long && !isOpen ? "line-clamp-4" : ""
                          }`}
                        >
                          {review.comment}
                        </p>
                        {long && (
                          <button
                            type="button"
                            onClick={() => toggleExpanded(review.id)}
                            aria-expanded={isOpen}
                            className="mt-1 text-xs font-semibold text-brand-600 hover:underline"
                          >
                            {isOpen ? "Show less" : "Read more"}
                          </button>
                        )}
                      </>
                    ) : (
                      <p className="mt-2 text-sm text-ink-soft">No comment left.</p>
                    )}
                  </div>
                </div>

                {status === "authenticated" && myIds.has(review.id) && (
                  <div className="mt-3 border-t border-border/60 pt-3">
                    {confirmId === review.id ? (
                      <div className="flex flex-wrap items-center gap-2">
                        <p className="w-full text-xs text-ink-soft">
                          Delete this review? You can write a new one later.
                        </p>
                        <button
                          type="button"
                          onClick={() => void handleDelete(review.id)}
                          disabled={Boolean(deletingId) || Boolean(removingId)}
                          className="motion-press rounded-full border border-red-300 px-3 py-1.5 text-xs font-semibold text-red-600 transition-colors hover:bg-red-50 disabled:opacity-50 dark:border-red-500/40 dark:text-red-400 dark:hover:bg-red-500/10"
                        >
                          {deletingId === review.id ? "Deleting…" : "Yes, delete"}
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setConfirmId(null);
                            setDeleteError("");
                          }}
                          disabled={Boolean(deletingId) || Boolean(removingId)}
                          className="motion-press rounded-full px-3 py-1.5 text-xs font-semibold text-ink-soft transition-colors hover:bg-bg disabled:opacity-50"
                        >
                          Cancel
                        </button>
                      </div>
                    ) : (
                      <button
                        type="button"
                        onClick={() => {
                          setConfirmId(review.id);
                          setDeleteError("");
                        }}
                        disabled={Boolean(deletingId) || Boolean(removingId)}
                        className="motion-press text-xs font-semibold text-ink-soft transition-colors hover:text-red-600 disabled:opacity-50 dark:hover:text-red-400"
                      >
                        Delete my review
                      </button>
                    )}
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}

      {visible.length > page.length && (
        <div className="text-center">
          <button
            type="button"
            onClick={() => setShown((n) => n + PAGE_SIZE)}
            className="rounded-full border border-brand-500 px-5 py-2.5 text-sm font-semibold text-brand-600 transition-colors hover:bg-brand-50 dark:hover:bg-brand-500/10"
          >
            Show more reviews ({visible.length - page.length} left)
          </button>
        </div>
      )}
    </div>
  );
}

export default ReviewsSection;
