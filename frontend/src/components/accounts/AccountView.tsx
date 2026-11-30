"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { useAuthModal } from "@/lib/auth-modal-context";
import { displayStatus, getBookingBucket, statusTone } from "@/lib/booking-utils";
import type { Booking } from "@/types";
import { Button } from "../ui/Button";
import { useAuth } from "@/lib/auth-context";
import { getMyBookings, getMyReviews, type MyReview } from "@/lib/api-client";
import {
  findMyReview,
  notifyReviewsChanged,
  onlyMine,
  REVIEWS_CHANGED_EVENT,
} from "@/lib/review-utils";
import { Badge } from "../ui/Badge";
import { Skeleton } from "../ui/Skeleton";
import { AccountSidebar } from "./AccountSidebar";
import { BookingDetailsModal, CancelBookingControl } from "./BookingDetailsModal";
import { ReviewForm } from "../reviews/ReviewForm";

const tabs = ["Upcoming", "Completed", "Cancelled"] as const;

export function AccountView() {
  const { status, user } = useAuth();
  const { openLogin } = useAuthModal();
  const [bookings, setBookings] = useState<Booking[]>([]);
  const [myReviews, setMyReviews] = useState<MyReview[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [activeTab, setActiveTab] = useState<(typeof tabs)[number]>("Upcoming");
  const [selectedBooking, setSelectedBooking] = useState<Booking | null>(null);
  const [reviewOpenId, setReviewOpenId] = useState<string | null>(null);

  useEffect(() => {
    if (status !== "authenticated") return;
    let cancelled = false;
    const loadReviews = () => {
      getMyReviews().then((r) => !cancelled && setMyReviews(r)).catch(() => {});
    };
    loadReviews();
    getMyBookings()
      .then((result) => {
        if (!cancelled) {
          setBookings(result);
          setLoading(false);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setError("Could not load your bookings. Please refresh the page.");
          setLoading(false);
        }
      });
    const onFocus = () => loadReviews();
    window.addEventListener("focus", onFocus);
    window.addEventListener(REVIEWS_CHANGED_EVENT, loadReviews);
    return () => {
      cancelled = true;
      window.removeEventListener("focus", onFocus);
      window.removeEventListener(REVIEWS_CHANGED_EVENT, loadReviews);
    };
  }, [status]);

  if (status === "loading") {
    return (
      <div className="mx-auto max-w-6xl px-4 py-8">
        <div className="grid grid-cols-1 gap-8 md:grid-cols-[220px_1fr]">
          <Skeleton className="h-48 rounded-card" />
          <div className="space-y-4">
            <Skeleton className="h-8 w-48" />
            <Skeleton className="h-24 rounded-card" />
            <Skeleton className="h-24 rounded-card" />
          </div>
        </div>
      </div>
    );
  }

  if (status === "anonymous" || !user) {
    return (
      <div className="mx-auto flex max-w-6xl flex-col items-center px-4 py-24 text-center">
        <div className="mb-4 flex h-14 w-14 items-center justify-center rounded-full bg-brand-50 text-2xl">
          🔒
        </div>
        <h1 className="text-2xl font-bold">Log in to view your bookings</h1>
        <p className="mt-2 max-w-sm text-sm text-ink-soft">
          Your bookings, saved stays, and reviews live here once you&apos;re
          signed in.
        </p>
        <Button className="mt-6" onClick={openLogin}>
          Log in
        </Button>
      </div>
    );
  }

  const myBookings = onlyMine(bookings, user?.id);
  const visibleBookings = myBookings.filter(
    (b) => displayStatus(b, myReviews) === activeTab,
  );

  // Update local state immediately so tabs, badges and available actions
  // re-bucket without waiting for a reload or another request.
  function handleCancelled(id: string) {
    setBookings((prev) =>
      prev.map((b) =>
        b.id === id ? { ...b, rawStatus: "cancelled", status: "Cancelled" } : b,
      ),
    );
  }

  function handleReviewed(review: (typeof myReviews)[number]) {
    setMyReviews((prev) => [review, ...prev.filter((r) => r.id !== review.id)]);
    setReviewOpenId(null);
    notifyReviewsChanged();
  }

  return (
    <div className="mx-auto max-w-6xl px-4 py-4">
      <div className="grid grid-cols-1 gap-8 md:grid-cols-[220px_1fr]">
        <AccountSidebar user={user} />
        <div>
          <h1 className="mb-4 text-2xl font-bold">My bookings</h1>
          <div className="mb-6 flex gap-2 border-b border-border/20">
            {tabs.map((tab) => (
              <button
                key={tab}
                onClick={() => setActiveTab(tab)}
                className={`motion-press -mb-px border-b-2 px-3 py-2 text-sm font-semibold ${activeTab === tab ? "border-brand-500 text-brand-600" : "border-transparent text-ink-soft"}`}
              >
                {tab}
              </button>
            ))}
          </div>

          {error ? (
            <p className="py-12 text-center text-sm text-ink-soft">{error}</p>
          ) : loading ? (
            <div className="space-y-4">
              {[1, 2].map((n) => (
                <Skeleton key={n} className="h-24 rounded-card" />
              ))}
            </div>
          ) : visibleBookings.length > 0 ? (
            <div className="space-y-4">
              {visibleBookings.map((booking) => {
                const bucket = getBookingBucket(booking, myReviews);
                const existingReview = findMyReview(booking.id, myReviews);
                return (
                  <div
                    key={booking.id}
                    className="motion-lift flex flex-col gap-4 rounded-card border border-border bg-surface p-4 shadow-sm sm:flex-row sm:items-center"
                  >
                    <div className="flex h-20 w-full shrink-0 items-center justify-center rounded-lg bg-brand-50 text-xl font-semibold text-brand-600 sm:w-28">
                      {(booking.hotelName.trim().charAt(0) || "S").toUpperCase()}
                    </div>
                    <div className="flex-1">
                      <div className="flex items-center gap-2">
                        <h3 className="font-semibold">{booking.hotelName}</h3>
                        <Badge tone={statusTone(displayStatus(booking, myReviews))}>
                          {displayStatus(booking, myReviews)}
                        </Badge>
                      </div>
                      <p className="text-sm text-ink-soft">{booking.location}</p>
                      <p className="text-sm text-ink-soft">
                        {booking.checkIn} &#x2192; {booking.checkOut} &#x2022;{" "}
                        {booking.guests} guests
                      </p>
                      <p className="text-xs text-ink-soft">
                        Booking ID: {booking.id}
                      </p>
                    </div>
                    <div className="flex w-full flex-col items-start gap-2 sm:w-auto">
                      <button
                        onClick={() => setSelectedBooking(booking)}
                        className="text-sm font-semibold text-brand-600 hover:underline"
                      >
                        View details
                      </button>
                      <CancelBookingControl
                        booking={booking}
                        reviews={myReviews}
                        onCancelled={handleCancelled}
                      />
                      {bucket === "completed" &&
                        (existingReview ? (
                          <div className="flex flex-wrap items-center gap-2">
                            <Badge tone="success">Reviewed</Badge>
                            <Link
                              href="/account/reviews"
                              className="text-sm font-semibold text-brand-600 hover:underline"
                            >
                              View your reviews
                            </Link>
                          </div>
                        ) : reviewOpenId === booking.id ? (
                          <div className="w-full min-w-[240px] sm:w-72">
                            <ReviewForm
                              bookingId={booking.id}
                              onCancel={() => setReviewOpenId(null)}
                              onSaved={handleReviewed}
                            />
                          </div>
                        ) : (
                          <Button onClick={() => setReviewOpenId(booking.id)}>
                            Write a review
                          </Button>
                        ))}
                    </div>
                  </div>
                );
              })}
            </div>
          ) : (
            <p className="rounded-card border border-dashed border-border/10 py-12 text-center text-sm text-ink-soft">
              No {activeTab.toLowerCase()} bookings.
            </p>
          )}
        </div>
      </div>

      {selectedBooking && (
        <BookingDetailsModal
          booking={selectedBooking}
          reviews={myReviews}
          onClose={() => setSelectedBooking(null)}
          onCancelled={handleCancelled}
          onReviewed={handleReviewed}
        />
      )}
    </div>
  );
}