"use client";

import { useState } from "react";
import Link from "next/link";
import { Modal } from "../auth/Modal";
import { Badge } from "../ui/Badge";
import { Button } from "../ui/Button";
import { ReviewForm } from "../reviews/ReviewForm";
import { canCancelBooking, displayStatus, getBookingBucket, statusTone } from "@/lib/booking-utils";
import { ApiError, cancelBooking, type MyReview } from "@/lib/api-client";
import { findMyReview } from "@/lib/review-utils";
import type { Booking } from "@/types";

/**
 * Shared by the account card and the details modal. Renders nothing at all
 * unless the stay is still an upcoming, pending booking with a future check-out.
 */
export function CancelBookingControl({
  booking,
  reviews,
  onCancelled,
}: {
  booking: Booking;
  reviews: MyReview[];
  onCancelled: (id: string) => void;
}) {
  const [confirming, setConfirming] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const [error, setError] = useState("");

  if (!canCancelBooking(booking, reviews)) return null;

  async function handleCancel() {
    setCancelling(true);
    setError("");
    try {
      await cancelBooking(booking.id);
      onCancelled(booking.id);
    } catch (err) {
      setError(
        err instanceof ApiError
          ? err.message
          : "Could not cancel. Please try again.",
      );
      setCancelling(false);
    }
  }

  return (
    <div className="mt-1">
      {confirming ? (
        <div className="space-y-2">
          <p className="text-xs text-ink-soft">Cancel this booking?</p>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => void handleCancel()}
              disabled={cancelling}
              className="motion-press rounded-full border border-red-300 px-3 py-1.5 text-xs font-semibold text-red-600 transition-colors hover:bg-red-50 disabled:opacity-50 dark:border-red-500/40 dark:text-red-400 dark:hover:bg-red-500/10"
            >
              {cancelling ? "Cancelling…" : "Yes, cancel"}
            </button>
            <button
              type="button"
              onClick={() => {
                setConfirming(false);
                setError("");
              }}
              disabled={cancelling}
              className="motion-press rounded-full px-3 py-1.5 text-xs font-semibold text-ink-soft transition-colors hover:bg-bg disabled:opacity-50"
            >
              Keep booking
            </button>
          </div>
        </div>
      ) : (
        <button
          type="button"
          onClick={() => setConfirming(true)}
          className="motion-press rounded-full border border-red-300 px-3 py-1.5 text-xs font-semibold text-red-600 transition-colors hover:bg-red-50 dark:border-red-500/40 dark:text-red-400 dark:hover:bg-red-500/10"
        >
          Cancel booking
        </button>
      )}
      {error && (
        <p role="alert" className="mt-2 text-xs font-medium text-red-600 dark:text-red-400">
          {error}
        </p>
      )}
    </div>
  );
}

export function BookingDetailsModal({
  booking,
  reviews,
  onClose,
  onCancelled,
  onReviewed,
}: {
  booking: Booking;
  reviews: MyReview[];
  onClose: () => void;
  onCancelled?: (id: string) => void;
  onReviewed?: (review: MyReview) => void;
}) {
  const [writingReview, setWritingReview] = useState(false);
  const bucket = getBookingBucket(booking, reviews);
  const existingReview = findMyReview(booking.id, reviews);

  return (
    <Modal onClose={onClose}>
      <div className="rounded-card border border-border/10 bg-surface p-6 shadow-xl">
        <div className="mb-4 flex items-center gap-2">
          <h2 className="text-lg font-bold">{booking.hotelName}</h2>
          <Badge tone={statusTone(displayStatus(booking, reviews))}>
            {displayStatus(booking, reviews)}
          </Badge>
        </div>
        <dl className="space-y-2.5 text-sm">
          <Row label="Location" value={booking.location} />
          <Row label="Check-in" value={booking.checkIn} />
          <Row label="Check-out" value={booking.checkOut} />
          <Row label="Guests" value={String(booking.guests)} />
          <Row label="Booking ID" value={booking.id} mono />
        </dl>

        <CancelBookingControl
          booking={booking}
          reviews={reviews}
          onCancelled={(id) => {
            onCancelled?.(id);
            onClose();
          }}
        />

        {bucket === "completed" && (
          <div className="mt-5 border-t border-border/10 pt-4">
            {existingReview ? (
              <div className="flex flex-wrap items-center gap-3">
                <Badge tone="success">Reviewed</Badge>
                <Link
                  href="/account/reviews"
                  className="text-sm font-semibold text-brand-600 hover:underline"
                >
                  View your reviews
                </Link>
              </div>
            ) : writingReview ? (
              <ReviewForm
                bookingId={booking.id}
                onCancel={() => setWritingReview(false)}
                onSaved={(review) => {
                  setWritingReview(false);
                  onReviewed?.(review);
                }}
              />
            ) : (
              <Button onClick={() => setWritingReview(true)}>Write a review</Button>
            )}
          </div>
        )}
      </div>
    </Modal>
  );
}

function Row({
  label,
  value,
  mono,
}: {
  label: string;
  value: string;
  mono?: boolean;
}) {
  return (
    <div className="flex justify-between border-b border-border/10 pb-2.5 last:border-none">
      <dt className="text-ink-soft">{label}</dt>
      <dd className={mono ? "font-mono" : ""}>{value}</dd>
    </div>
  );
}
