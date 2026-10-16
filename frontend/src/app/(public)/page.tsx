import Link from "next/link";
import { HandCoins, PlayCircle, ShieldCheck, MessagesSquare } from "lucide-react";
import Destination from "@/components/home/Destination";
import HeroSlideShow from "@/components/home/HeroSlideShow";
import Recommendation from "@/components/home/Recommendation";
import ReelsStrip from "@/components/home/ReelsStrip";

// Recommendation fetches live data — never bake it into the build.
export const dynamic = "force-dynamic";

const trustItems = [
  {
    icon: ShieldCheck,
    title: "Independent stays",
    body: "Family-run hotels, villas and homestays.",
  },
  {
    icon: PlayCircle,
    title: "Watch first",
    body: "Short videos show the real rooms.",
  },
  {
    icon: HandCoins,
    title: "Pay your way",
    body: "eSewa, Khalti or card at checkout.",
  },
  {
    icon: MessagesSquare,
    title: "Local help",
    body: "Ask the assistant anything, anytime.",
  },
];

function TrustStrip() {
  return (
    <section aria-label="Why book with us" className="py-12 md:py-14">
      <div className="mx-auto grid max-w-7xl grid-cols-1 gap-x-4 gap-y-8 px-4 sm:grid-cols-2 lg:grid-cols-4">
        {trustItems.map((item, i) => (
          <div
            key={item.title}
            className="reveal flex items-start gap-3"
            style={{ "--reveal-delay": `${i * 70}ms` } as React.CSSProperties}
          >
            <span className="neo-sm flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-brand-700 dark:text-brand-300">
              <item.icon className="h-5 w-5" aria-hidden="true" />
            </span>
            <span>
              <span className="block text-sm font-bold">{item.title}</span>
              <span className="mt-0.5 block text-sm leading-snug text-ink-soft">
                {item.body}
              </span>
            </span>
          </div>
        ))}
      </div>
    </section>
  );
}

function HostBand() {
  return (
    <section className="px-4 pb-16 md:pb-20">
      <div className="neo-raised reveal mx-auto flex max-w-7xl flex-col items-start gap-5 rounded-card p-8 md:flex-row md:items-center md:justify-between md:p-10">
        <div>
          <h2 className="text-balance text-2xl font-bold tracking-tight md:text-3xl">
            Own a stay in Nepal?
          </h2>
          <p className="mt-2 max-w-[52ch] text-sm leading-relaxed text-ink-soft md:text-base">
            Join the independent hotels, villas and homestays already taking
            online bookings with Sansaaric Stay.
          </p>
        </div>
        <Link
          href="/contact"
          className="btn-primary inline-flex shrink-0 items-center justify-center rounded-full bg-brand-600 px-6 py-3 text-sm font-semibold text-white hover:bg-brand-700"
        >
          List your property
        </Link>
      </div>
    </section>
  );
}

export default function HomePage() {
  return (
    <div>
      <HeroSlideShow />
      <TrustStrip />
      <ReelsStrip />
      <Recommendation />
      <Destination />
      <HostBand />
    </div>
  );
}
