import type { Booking } from "@/types";

export type BookingBucket = "upcoming" | "completed" | "cancelled";

interface ReviewRef {
  bookingId: string;
}

/** YYYY-MM-DD in the guest's local timezone (never UTC). */
function todayLocalISO(): string {
  const now = new Date();
  return [
    now.getFullYear(),
    String(now.getMonth() + 1).padStart(2, "0"),
    String(now.getDate()).padStart(2, "0"),
  ].join("-");
}

function hasReview(booking: Booking, reviews: ReviewRef[]): boolean {
  return booking.hasReview === true || reviews.some((review) => review.bookingId === booking.id);
}

/**
 * The tab a booking belongs to.
 * - cancelled: rawStatus cancelled
 * - completed: rawStatus completed, or has a review, or check-out is today or earlier in local date and status is pending/confirmed
 * - otherwise upcoming
 */
export function getBookingBucket(booking: Booking, reviews: ReviewRef[] = []): BookingBucket {
  if (booking.rawStatus === "cancelled") return "cancelled";
  if (booking.rawStatus === "completed") return "completed";
  if (hasReview(booking, reviews)) return "completed";
  if (
    booking.checkOut !== "" &&
    booking.checkOut <= todayLocalISO() &&
    (booking.rawStatus === "pending" || booking.rawStatus === "confirmed")
  ) {
    return "completed";
  }
  return "upcoming";
}

/**
 * A booking may only be cancelled while it is still an upcoming, pending stay
 * whose check-out date has not arrived yet (compared as a local date).
 */
export function canCancelBooking(booking: Booking, reviews: ReviewRef[] = []): boolean {
  return (
    getBookingBucket(booking, reviews) === "upcoming" &&
    booking.rawStatus === "pending" &&
    booking.checkOut !== "" &&
    booking.checkOut > todayLocalISO()
  );
}

export function displayStatus(booking: Booking, reviews: ReviewRef[] = []): Booking["status"] {
  const bucket = getBookingBucket(booking, reviews);
  if (bucket === "cancelled") return "Cancelled";
  if (bucket === "completed") return "Completed";
  return "Upcoming";
}

export function statusTone(status: Booking["status"]) {
  if (status === "Upcoming") return "brand" as const;
  if (status === "Completed") return "success" as const;
  return "neutral" as const;
}
