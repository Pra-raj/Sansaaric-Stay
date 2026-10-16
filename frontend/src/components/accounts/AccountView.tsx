"use client";

import { useEffect, useState } from "react";
import { MapPin } from "lucide-react";
import { useAuth } from "@/lib/auth-context";
import { statusTone } from "@/lib/booking-utils";
import type { Booking } from "@/types";
import { getMyBookings } from "@/lib/api-client";
import { getSeedMedia } from "@/lib/seed-media";
import { Badge } from "../ui/Badge";
import { Skeleton } from "../ui/Skeleton";
import { AccountSidebar } from "./AccountSidebar";
import { BookingDetailsModal } from "./BookingDetailsModal";
import { LoginGate } from "./LoginGate";
import { ReviewModal } from "./ReviewModal";

const tabs = ["Upcoming", "Completed", "Cancelled"] as const;

export function AccountView() {
  const { isLoggedIn, user } = useAuth();
  const [bookings, setBookings] = useState<Booking[]>([]);
  const [loading, setLoading] = useState(true);
  const [activeTab, setActiveTab] = useState<(typeof tabs)[number]>("Upcoming");
  const [selectedBooking, setSelectedBooking] = useState<Booking | null>(null);
  const [reviewBooking, setReviewBooking] = useState<Booking | null>(null);
  const [reviewedIds, setReviewedIds] = useState<string[]>([]);

  useEffect(() => {
    if (!isLoggedIn) return;
    let cancelled = false;
    getMyBookings().then((result) => {
      if (!cancelled) {
        setBookings(result);
        setLoading(false);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [isLoggedIn]);

  if (!isLoggedIn || !user) {
    return (
      <LoginGate
        icon="lock"
        title="Log in to view your bookings"
        body="Your bookings, saved stays, and reviews live here once you're signed in."
      />
    );
  }

  const visibleBookings = bookings.filter((b) => b.status === activeTab);

  return (
    <div className="mx-auto max-w-7xl px-4 py-8">
      <div className="grid grid-cols-1 gap-8 md:grid-cols-[220px_1fr]">
        <AccountSidebar user={user} />
        <div className="min-w-0">
          <h1 className="mb-4 text-2xl font-bold tracking-tight md:text-3xl">
            My bookings
          </h1>
          <div className="neo-pressed mb-6 flex w-fit gap-1 rounded-full p-1">
            {tabs.map((tab) => (
              <button
                key={tab}
                onClick={() => setActiveTab(tab)}
                aria-pressed={activeTab === tab}
                className={`rounded-full px-4 py-1.5 text-sm font-semibold transition-all ${
                  activeTab === tab
                    ? "bg-brand-600 text-white shadow-[inset_2px_2px_6px_rgb(0_0_0/0.3)]"
                    : "text-ink-soft hover:text-ink"
                }`}
              >
                {tab}
              </button>
            ))}
          </div>

          {loading ? (
            <div className="space-y-4">
              {[1, 2].map((n) => (
                <Skeleton key={n} className="h-24 rounded-card" />
              ))}
            </div>
          ) : visibleBookings.length > 0 ? (
            <div className="space-y-4">
              {visibleBookings.map((booking) => {
                const media = getSeedMedia(booking.hotelName);
                return (
                  <div
                    key={booking.id}
                    className="neo-raised flex flex-col gap-4 rounded-card p-4 sm:flex-row sm:items-center"
                  >
                    {media ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img
                        src={media.images[0]}
                        alt=""
                        loading="lazy"
                        className="h-20 w-full shrink-0 rounded-field object-cover sm:w-28"
                      />
                    ) : (
                      <div
                        aria-hidden="true"
                        className="flex h-20 w-full shrink-0 items-center justify-center rounded-field bg-brand-100 text-brand-700 dark:bg-brand-900/50 dark:text-brand-300 sm:w-28"
                      >
                        <MapPin className="h-5 w-5" />
                      </div>
                    )}
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <h3 className="font-semibold">{booking.hotelName}</h3>
                        <Badge tone={statusTone(booking.status)}>
                          {booking.status}
                        </Badge>
                      </div>
                      <p className="mt-0.5 text-sm text-ink-soft">
                        {booking.location}
                      </p>
                      <p className="tnum text-sm text-ink-soft">
                        {booking.checkIn} &#x2192; {booking.checkOut} &#x2022;{" "}
                        {booking.guests} guests
                      </p>
                      <p className="tnum text-xs text-ink-soft">
                        Booking ID: {booking.id}
                      </p>
                    </div>
                    <div className="flex shrink-0 flex-row gap-4 sm:flex-col sm:items-end sm:gap-1">
                      <button
                        onClick={() => setSelectedBooking(booking)}
                        className="text-sm font-semibold text-brand-700 hover:underline dark:text-brand-300"
                      >
                        View details
                      </button>
                      {booking.status === "Completed" &&
                        !reviewedIds.includes(booking.id) && (
                          <button
                            onClick={() => setReviewBooking(booking)}
                            className="text-sm font-semibold text-brand-700 hover:underline dark:text-brand-300"
                          >
                            Write a review
                          </button>
                        )}
                    </div>
                  </div>
                );
              })}
            </div>
          ) : (
            <div className="rounded-card bg-surface/60 px-6 py-12 text-center text-sm text-ink-soft">
              No {activeTab.toLowerCase()} bookings.
            </div>
          )}
        </div>
      </div>

      {selectedBooking && (
        <BookingDetailsModal
          booking={selectedBooking}
          onClose={() => setSelectedBooking(null)}
        />
      )}

      {reviewBooking && (
        <ReviewModal
          booking={reviewBooking}
          onClose={() => setReviewBooking(null)}
          onSubmitted={(id) => setReviewedIds((prev) => [...prev, id])}
        />
      )}
    </div>
  );
}
