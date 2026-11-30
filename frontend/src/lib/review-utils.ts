import type { Booking } from "@/types";
import type { MyReview } from "./api-client";

/** Same-window signal so account tabs can re-bucket after a review is written or deleted. */
export const REVIEWS_CHANGED_EVENT = "sansaaric:reviews-changed";

export function notifyReviewsChanged(): void {
  if (typeof window !== "undefined") {
    window.dispatchEvent(new Event(REVIEWS_CHANGED_EVENT));
  }
}

/** Only this customer's bookings (staff accounts receive everyone's). */
export function onlyMine(bookings: Booking[], userId?: string): Booking[] {
  if (!userId) return bookings;
  return bookings.filter((b) => !b.userId || b.userId === userId);
}

/** A stay can be reviewed once it has ended, was not cancelled, and has no review yet. */
/** YYYY-MM-DD in local time, so a Nepal guest can review on check-out day. */
function todayLocalISO(): string {
  const now = new Date();
  return [
    now.getFullYear(),
    String(now.getMonth() + 1).padStart(2, "0"),
    String(now.getDate()).padStart(2, "0"),
  ].join("-");
}

/** The logged-in guest's review for one booking, if they have written one. */
export function findMyReview(bookingId: string, reviews: MyReview[]): MyReview | undefined {
  return reviews.find((review) => review.bookingId === bookingId);
}

export function canReview(b: Booking, reviews: MyReview[]): boolean {
  if (b.hasReview === true) return false;
  if (b.rawStatus === "cancelled") return false;
  if (reviews.some((r) => r.bookingId === b.id)) return false;
  const today = todayLocalISO();
  return b.checkOut !== "" && b.checkOut <= today;
}
