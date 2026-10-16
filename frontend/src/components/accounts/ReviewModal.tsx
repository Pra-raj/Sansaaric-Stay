"use client";

import { useState } from "react";
import { Star } from "lucide-react";
import { Modal } from "../auth/Modal";
import { Button } from "../ui/Button";
import { submitReview } from "@/lib/api-client";
import type { Booking } from "@/types";

export function ReviewModal({
  booking,
  onClose,
  onSubmitted,
}: {
  booking: Booking;
  onClose: () => void;
  onSubmitted: (bookingId: string) => void;
}) {
  const [rating, setRating] = useState(0);
  const [hovered, setHovered] = useState(0);
  const [comment, setComment] = useState("");
  const [attempted, setAttempted] = useState(false);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState("");

  const shown = hovered || rating;
  const commentValid = comment.trim().length >= 10;

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setAttempted(true);
    setError("");
    if (rating < 1 || !commentValid) return;
    setSending(true);
    try {
      await submitReview({ bookingId: booking.id, rating, comment: comment.trim() });
      onSubmitted(booking.id);
      onClose();
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Couldn't send your review. Try again.",
      );
    } finally {
      setSending(false);
    }
  }

  return (
    <Modal onClose={onClose}>
      <form
        onSubmit={handleSubmit}
        noValidate
        className="neo-raised rounded-modal p-6"
      >
        <h2 className="text-lg font-bold">Review your stay</h2>
        <p className="mt-1 text-sm text-ink-soft">{booking.hotelName}</p>

        <div
          className="mt-4 flex gap-1.5"
          role="radiogroup"
          aria-label="Your rating"
        >
          {[1, 2, 3, 4, 5].map((n) => (
            <button
              key={n}
              type="button"
              role="radio"
              aria-checked={rating === n}
              aria-label={`${n} star${n === 1 ? "" : "s"}`}
              onClick={() => setRating(n)}
              onMouseEnter={() => setHovered(n)}
              onMouseLeave={() => setHovered(0)}
              className="rounded-full p-1 transition-transform hover:scale-110"
            >
              <Star
                aria-hidden="true"
                className={`h-7 w-7 ${
                  n <= shown ? "text-accent-500" : "text-ink/20"
                }`}
                fill="currentColor"
              />
            </button>
          ))}
        </div>
        {attempted && rating < 1 && (
          <p className="mt-1 text-xs font-medium text-red-600">
            Pick a star rating.
          </p>
        )}

        <div className="mt-4 flex w-full min-w-0 flex-col gap-1.5">
          <label
            htmlFor="review-comment"
            className="text-xs font-semibold uppercase tracking-wide text-ink-soft"
          >
            Your review
          </label>
          <textarea
            id="review-comment"
            rows={4}
            maxLength={2000}
            placeholder="What was the stay like?"
            value={comment}
            onChange={(e) => setComment(e.target.value)}
            className={`neo-pressed min-h-24 w-full min-w-0 rounded-field border-2 border-transparent px-4 py-2.5 text-sm text-ink outline-none transition-shadow placeholder:text-ink-soft focus:border-brand-500/60 ${
              attempted && !commentValid ? "border-red-500/70" : ""
            }`}
          />
          {attempted && !commentValid && (
            <p className="text-xs font-medium text-red-600">
              Tell us a little more (10 characters minimum).
            </p>
          )}
        </div>

        {error && (
          <p className="mt-3 text-xs font-medium text-red-600">{error}</p>
        )}

        <div className="mt-5 flex justify-end gap-3">
          <Button type="button" variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" disabled={sending}>
            {sending ? "Sending…" : "Send review"}
          </Button>
        </div>
      </form>
    </Modal>
  );
}
