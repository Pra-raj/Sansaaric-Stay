import Link from "next/link";
import { HandCoins, MessagesSquare, PlayCircle } from "lucide-react";
import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "List your property",
  description:
    "Put your hotel, villa or homestay on Sansaaric Stay and take online bookings.",
};

const steps = [
  {
    icon: MessagesSquare,
    title: "Tell us about your stay",
    body: "Rooms, prices, photos and policies. Message us and we will set everything up with you.",
  },
  {
    icon: PlayCircle,
    title: "Show it on video",
    body: "Short video previews do the selling. Guests book the rooms they have already seen.",
  },
  {
    icon: HandCoins,
    title: "Take online bookings",
    body: "Guests pay by eSewa, Khalti or card. You get the reservation with guest details included.",
  },
];

export default function PartnerPage() {
  return (
    <div className="mx-auto max-w-7xl px-4 py-12 md:py-16">
      <div className="max-w-3xl">
        <h1 className="text-balance text-4xl font-bold tracking-tight md:text-5xl">
          List your property.
        </h1>
        <p className="mt-4 max-w-[62ch] text-base leading-relaxed text-ink-soft md:text-lg">
          Sansaaric Stay exists to help small hospitality businesses grow. If
          you run an independent hotel, villa or homestay in Nepal, we put
          you online and bring you direct bookings.
        </p>
      </div>

      <div className="mt-12 grid grid-cols-1 gap-6 sm:grid-cols-3">
        {steps.map((s, i) => (
          <div
            key={s.title}
            className="neo-raised reveal rounded-card p-6"
            style={{ "--reveal-delay": `${i * 80}ms` } as React.CSSProperties}
          >
            <span className="neo-sm flex h-11 w-11 items-center justify-center rounded-full text-brand-700 dark:text-brand-300">
              <s.icon className="h-5 w-5" aria-hidden="true" />
            </span>
            <h2 className="mt-4 font-bold">{s.title}</h2>
            <p className="mt-1.5 text-sm leading-relaxed text-ink-soft">
              {s.body}
            </p>
          </div>
        ))}
      </div>

      <div className="neo-raised reveal mt-12 flex flex-col items-start gap-5 rounded-card p-8 md:flex-row md:items-center md:justify-between md:p-10">
        <div>
          <h2 className="text-balance text-2xl font-bold tracking-tight md:text-3xl">
            Ready when you are.
          </h2>
          <p className="mt-2 max-w-[52ch] text-sm leading-relaxed text-ink-soft md:text-base">
            Send a message with your property name and location, or call the
            team directly.
          </p>
        </div>
        <div className="flex shrink-0 flex-wrap gap-3">
          <Link
            href="/contact"
            className="btn-primary inline-flex items-center justify-center rounded-full bg-brand-600 px-6 py-3 text-sm font-semibold text-white hover:bg-brand-700"
          >
            Contact us
          </Link>
          <a
            href="tel:+97714567890"
            className="neo-pressed neo-pressable tnum inline-flex items-center justify-center rounded-full px-6 py-3 text-sm font-semibold text-brand-700 dark:text-brand-300"
          >
            +977 1 456 7890
          </a>
        </div>
      </div>
    </div>
  );
}
