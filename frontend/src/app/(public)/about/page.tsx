import Link from "next/link";
import { HandCoins, PlayCircle, Store } from "lucide-react";
import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "About us",
  description:
    "Sansaaric Stay helps independent hotels, villas and homestays across Nepal take online bookings.",
};

const values = [
  {
    icon: Store,
    title: "Independently owned",
    body: "Family-run hotels, villas and homestays. Booking direct supports the people who run them.",
  },
  {
    icon: PlayCircle,
    title: "Watch before you book",
    body: "Short videos show the real rooms, views and surroundings before you pay anything.",
  },
  {
    icon: HandCoins,
    title: "Pay your way",
    body: "Check out with eSewa, Khalti or a card, and get your confirmation by email.",
  },
];

const steps = [
  {
    title: "Find your stay",
    body: "Search by destination, compare prices and ratings across Nepal.",
  },
  {
    title: "Ask anything",
    body: "Message the assistant about rooms, policies or the area.",
  },
  {
    title: "Book in minutes",
    body: "Pick dates, add guest details and pay. Done.",
  },
];

export default function AboutPage() {
  return (
    <div className="mx-auto max-w-7xl px-4 py-12 md:py-16">
      <div className="max-w-3xl">
        <h1 className="text-balance text-4xl font-bold tracking-tight md:text-5xl">
          Small stays, booked directly.
        </h1>
        <p className="mt-4 max-w-[62ch] text-base leading-relaxed text-ink-soft md:text-lg">
          Sansaaric Stay exists to help small hospitality businesses across
          Nepal grow. We bring independently owned hotels, resorts, villas and
          homestays online, so guests can preview them on video and book in
          minutes, without the stay losing its independence.
        </p>
      </div>

      <div className="mt-12 grid grid-cols-1 gap-6 sm:grid-cols-3">
        {values.map((v, i) => (
          <div
            key={v.title}
            className="neo-raised reveal rounded-card p-6"
            style={{ "--reveal-delay": `${i * 80}ms` } as React.CSSProperties}
          >
            <span className="neo-sm flex h-11 w-11 items-center justify-center rounded-full text-brand-700 dark:text-brand-300">
              <v.icon className="h-5 w-5" aria-hidden="true" />
            </span>
            <h2 className="mt-4 font-bold">{v.title}</h2>
            <p className="mt-1.5 text-sm leading-relaxed text-ink-soft">
              {v.body}
            </p>
          </div>
        ))}
      </div>

      <h2 className="mb-6 mt-16 text-2xl font-bold tracking-tight md:text-3xl">
        How booking works
      </h2>
      <ol className="grid grid-cols-1 gap-6 sm:grid-cols-3">
        {steps.map((s, i) => (
          <li
            key={s.title}
            className="reveal flex gap-4"
            style={{ "--reveal-delay": `${i * 80}ms` } as React.CSSProperties}
          >
            <span
              aria-hidden="true"
              className="tnum neo-pressed flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-sm font-bold text-brand-700 dark:text-brand-300"
            >
              {i + 1}
            </span>
            <span>
              <span className="block font-bold">{s.title}</span>
              <span className="mt-1 block text-sm leading-relaxed text-ink-soft">
                {s.body}
              </span>
            </span>
          </li>
        ))}
      </ol>

      <div className="neo-raised reveal mt-16 flex flex-col items-start gap-5 rounded-card p-8 md:flex-row md:items-center md:justify-between md:p-10">
        <div>
          <h2 className="text-balance text-2xl font-bold tracking-tight md:text-3xl">
            Own a stay in Nepal?
          </h2>
          <p className="mt-2 max-w-[52ch] text-sm leading-relaxed text-ink-soft md:text-base">
            Tell us about your property and we will help you take online
            bookings.
          </p>
        </div>
        <div className="flex shrink-0 flex-wrap gap-3">
          <Link
            href="/contact"
            className="btn-primary inline-flex items-center justify-center rounded-full bg-brand-600 px-6 py-3 text-sm font-semibold text-white hover:bg-brand-700"
          >
            Contact us
          </Link>
          <Link
            href="/search"
            className="neo-pressed neo-pressable inline-flex items-center justify-center rounded-full px-6 py-3 text-sm font-semibold text-brand-700 dark:text-brand-300"
          >
            Find a stay
          </Link>
        </div>
      </div>
    </div>
  );
}
