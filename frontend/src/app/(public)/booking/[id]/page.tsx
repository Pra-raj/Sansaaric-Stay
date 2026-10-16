"use client";

import { useEffect, useState, use } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Check, Lock } from "lucide-react";
import StepIndicator from "@/components/booking/StepIndicator";
import BookingSummary from "@/components/booking/BookingSummary";
import { Button } from "@/components/ui/Button";
import Input from "@/components/ui/Input";
import { Skeleton } from "@/components/ui/Skeleton";
import { createBooking, getHotelById } from "@/lib/api-client";
import { isDateRangeValid, nightsBetween, todayISO } from "@/lib/date-utils";
import { isValidEmail } from "@/lib/validation";
import { useAuth } from "@/lib/auth-context";
import { useAuthModal } from "@/lib/auth-modal-context";
import type { BookingDraft, Hotel } from "@/types";

const MAX_GUESTS = 12;

export default function BookingFlowPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const router = useRouter();
  const { id } = use(params);
  const { isLoggedIn } = useAuth();
  const { openLogin } = useAuthModal();

  const [hotel, setHotel] = useState<Hotel | null>(null);
  const [hotelLoading, setHotelLoading] = useState(true);

  const [step, setStep] = useState(1);
  const [step1Attempted, setStep1Attempted] = useState(false);
  const [step2Attempted, setStep2Attempted] = useState(false);

  // Step 1 — trip details
  const [checkIn, setCheckIn] = useState("");
  const [checkOut, setCheckOut] = useState("");
  const [guestsInput, setGuestsInput] = useState("2");

  // Step 2 — guest info
  const [fullName, setFullName] = useState("");
  const [email, setEmail] = useState("");
  const [phone, setPhone] = useState("");

  // Step 3 — payment
  const [paymentMethod, setPaymentMethod] = useState<
    "eSewa" | "Khalti" | "Card"
  >("eSewa");
  const [agreedToPolicy, setAgreedToPolicy] = useState(false);
  const [agreeError, setAgreeError] = useState(false);
  const [paying, setPaying] = useState(false);
  const [paymentError, setPaymentError] = useState("");

  // Step 4 — confirmation
  const [bookingReference, setBookingReference] = useState("");

  useEffect(() => {
    let cancelled = false;
    getHotelById(id).then((result) => {
      if (!cancelled) {
        setHotel(result);
        setHotelLoading(false);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [id]);

  if (hotelLoading) {
    return (
      <div className="mx-auto max-w-7xl px-4 py-8">
        <Skeleton className="mb-8 h-6 w-64" />
        <div className="grid grid-cols-1 gap-8 lg:grid-cols-[1fr_360px]">
          <Skeleton className="h-96 rounded-card" />
          <Skeleton className="h-64 rounded-card" />
        </div>
      </div>
    );
  }

  if (!hotel) {
    return <p className="p-8">Hotel not found.</p>;
  }

  if (!isLoggedIn) {
    return (
      <div className="mx-auto flex max-w-6xl flex-col items-center px-4 py-24 text-center">
        <span className="neo-sm mb-5 flex h-14 w-14 items-center justify-center rounded-full text-brand-700 dark:text-brand-300">
          <Lock className="h-6 w-6" aria-hidden="true" />
        </span>
        <h1 className="text-balance text-2xl font-bold tracking-tight md:text-3xl">
          Log in to book {hotel.name}
        </h1>
        <p className="mt-2 max-w-sm text-sm text-ink-soft">
          Create a free account or log in to pick dates, add guest details, and
          pay.
        </p>
        <Button className="mt-6" onClick={openLogin}>
          Log in
        </Button>
      </div>
    );
  }

  const guests = parseInt(guestsInput, 10) || 0;
  const nights = nightsBetween(checkIn, checkOut);
  const dateRangeValid = isDateRangeValid(checkIn, checkOut);
  const guestsValid = guests >= 1 && guests <= MAX_GUESTS;
  const step1Valid = dateRangeValid && guestsValid;

  const nameValid = fullName.trim().length > 1;
  const emailValid = isValidEmail(email);
  const phoneValid = phone.replace(/[^\d]/g, "").length >= 7;
  const step2Valid = nameValid && emailValid && phoneValid;

  const serviceFee = 250;
  const total = hotel.startingPrice * Math.max(nights, 1) + serviceFee;

  const draft: BookingDraft = {
    hotelId: hotel.id,
    hotelName: hotel.name,
    checkIn: checkIn || "Not selected",
    checkOut: checkOut || "Not selected",
    guests,
    nights: Math.max(nights, 1),
    pricePerNight: hotel.startingPrice,
    serviceFee,
    total,
  };

  function goNext() {
    setStep((s) => s + 1);
  }

  function handleStep1Continue() {
    setStep1Attempted(true);
    if (step1Valid) goNext();
  }

  function handleStep2Continue() {
    setStep2Attempted(true);
    if (step2Valid) goNext();
  }

  async function handlePay() {
    setPaymentError("");
    if (!agreedToPolicy) {
      setAgreeError(true);
      return;
    }
    setPaying(true);
    try {
      const booking = await createBooking({
        hotelId: hotel!.id,
        checkIn,
        checkOut,
        guests,
        guestName: fullName,
        guestEmail: email,
        guestPhone: phone,
        paymentMethod,
      });
      setBookingReference(booking.id);
      setStep(4);
    } catch (err) {
      setPaymentError(
        err instanceof Error
          ? err.message
          : "Payment failed. Please try again.",
      );
    } finally {
      setPaying(false);
    }
  }

  return (
    <div className="mx-auto max-w-7xl px-4 py-8">
      <div className="mb-8">
        <StepIndicator current={step} />
      </div>

      <div className="grid grid-cols-1 items-start gap-8 lg:grid-cols-[1fr_360px]">
        <div className="neo-raised rounded-card p-6">
          {step === 1 && (
            <div className="space-y-4">
              <h2 className="text-lg font-semibold">Trip details</h2>
              <div className="grid grid-cols-2 gap-4">
                <Input
                  id="checkin"
                  label="Check-in"
                  type="date"
                  min={todayISO()}
                  value={checkIn}
                  onChange={(e) => setCheckIn(e.target.value)}
                  error={step1Attempted && !checkIn}
                  required
                />
                <Input
                  id="checkout"
                  label="Check-out"
                  type="date"
                  min={checkIn || todayISO()}
                  value={checkOut}
                  onChange={(e) => setCheckOut(e.target.value)}
                  error={step1Attempted && !checkOut}
                  required
                />
              </div>
              <Input
                id="guests"
                label="Guests"
                type="number"
                min={1}
                max={MAX_GUESTS}
                value={guestsInput}
                onChange={(e) =>
                  setGuestsInput(e.target.value.replace(/[^\d]/g, ""))
                }
                error={step1Attempted && !guestsValid}
              />
              {step1Attempted && guestsInput !== "" && !guestsValid && (
                <p className="text-xs font-medium text-red-600">
                  {guests < 1
                    ? "Enter at least 1 guest."
                    : `Enter no more than ${MAX_GUESTS} guests.`}
                </p>
              )}
            </div>
          )}

          {step === 2 && (
            <div className="space-y-4">
              <h2 className="text-lg font-semibold">Guest info</h2>
              <Input
                id="full-name"
                label="Full name"
                placeholder="Anika Sharma"
                value={fullName}
                onChange={(e) => setFullName(e.target.value)}
                error={step2Attempted && !nameValid}
                required
              />
              <Input
                id="email"
                label="Email"
                type="email"
                placeholder="anika@example.com"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                error={step2Attempted && !email}
                required
              />
              {step2Attempted && email.length > 0 && !emailValid && (
                <p className="text-xs font-medium text-red-600">
                  Enter a valid email address.
                </p>
              )}
              <Input
                id="phone"
                label="Phone"
                type="tel"
                inputMode="numeric"
                placeholder="98XXXXXXXX"
                value={phone}
                onChange={(e) =>
                  setPhone(e.target.value.replace(/[^\d +\-()]/g, ""))
                }
                error={step2Attempted && !phone}
                required
              />
              {step2Attempted && phone.length > 0 && !phoneValid && (
                <p className="text-xs font-medium text-red-600">
                  Enter a valid phone number.
                </p>
              )}
            </div>
          )}

          {step === 3 && (
            <div className="space-y-4">
              <h2 className="text-lg font-semibold">Payment</h2>
              <div className="grid grid-cols-3 gap-3">
                {(["eSewa", "Khalti", "Card"] as const).map((method) => {
                  const isSelected = paymentMethod === method;
                  return (
                    <label
                      key={method}
                      className={`relative flex cursor-pointer flex-col items-center gap-2 rounded-field p-4 text-sm font-semibold transition-all ${
                        isSelected
                          ? "bg-brand-600 text-white shadow-[inset_4px_4px_10px_rgb(0_0_0/0.3)]"
                          : "neo-sm neo-pressable text-ink"
                      }`}
                    >
                      <input
                        type="radio"
                        name="payment-method"
                        checked={isSelected}
                        onChange={() => setPaymentMethod(method)}
                        className="sr-only"
                      />
                      {method}
                      {isSelected && (
                        <Check
                          className="absolute right-2 top-2 h-4 w-4"
                          strokeWidth={3}
                          aria-hidden="true"
                        />
                      )}
                    </label>
                  );
                })}
              </div>
              <label
                className={`flex items-start gap-2 text-sm ${
                  agreeError ? "text-red-600" : "text-ink-soft"
                }`}
              >
                <input
                  type="checkbox"
                  checked={agreedToPolicy}
                  onChange={(e) => {
                    setAgreedToPolicy(e.target.checked);
                    if (e.target.checked) setAgreeError(false);
                  }}
                  className={`mt-0.5 h-4 w-4 rounded ${
                    agreeError ? "border-red-500" : "border-border"
                  }`}
                />
                I agree to the property&apos;s{" "}
                <Link
                  href="/cancellation-policy"
                  className="font-semibold text-brand-700 underline decoration-brand-700/40 underline-offset-2 hover:text-brand-600 dark:text-brand-300"
                >
                  cancellation policy
                </Link>
                .
              </label>
              {agreeError && (
                <p className="text-xs font-medium text-red-600">
                  You must agree to the cancellation policy to continue.
                </p>
              )}
              {paymentError && (
                <p className="text-xs font-medium text-red-600">
                  {paymentError}
                </p>
              )}
            </div>
          )}

          {step === 4 && (
            <div className="space-y-3 text-center">
              <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-full bg-brand-600 text-white shadow-[inset_3px_3px_8px_rgb(0_0_0/0.3)]">
                <Check className="h-7 w-7" strokeWidth={3} aria-hidden="true" />
              </div>
              <h2 className="text-lg font-bold">Booking confirmed</h2>
              <p className="mx-auto max-w-sm text-sm leading-relaxed text-ink-soft">
                A confirmation has been sent to your email with your booking
                reference.
              </p>
              {bookingReference && (
                <p className="tnum neo-pressed mx-auto w-fit rounded-full px-4 py-1.5 text-sm font-semibold text-ink">
                  Reference: {bookingReference}
                </p>
              )}
            </div>
          )}

          <div className="mt-8 flex justify-between">
            {step > 1 && step < 4 ? (
              <Button variant="ghost" onClick={() => setStep((s) => s - 1)}>
                Back
              </Button>
            ) : (
              <span />
            )}

            {step === 1 && (
              <Button onClick={handleStep1Continue}>
                Continue
              </Button>
            )}
            {step === 2 && (
              <Button onClick={handleStep2Continue}>
                Continue
              </Button>
            )}
            {step === 3 && (
              <Button onClick={handlePay} disabled={paying}>
                {paying
                  ? "Processing payment…"
                  : `Pay NPR ${draft.total.toLocaleString()}`}
              </Button>
            )}
            {step === 4 && (
              <Button
                onClick={() => router.push("/account")}
                className="ml-auto"
              >
                View my bookings
              </Button>
            )}
          </div>
        </div>

        <BookingSummary draft={draft} />
      </div>
    </div>
  );
}
