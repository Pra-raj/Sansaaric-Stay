import { getRecommendations } from "@/lib/api-client";
import RecommendationCardItem from "../search/RecommendationCard";
import { Reveal, RevealList } from "@/components/ui/Reveal";
import Link from "next/link";
import type { Hotel } from "@/types";

async function Recommendation() {
  let hotels: Hotel[] = [];
  let failed = false;
  try {
    hotels = await getRecommendations(4);
  } catch {
    failed = true;
  }

  return (
    <section className="relative isolate overflow-hidden bg-bg py-14">
      <div
        aria-hidden="true"
        className="motion-float pointer-events-none absolute -left-24 top-16 size-64 rounded-full bg-brand-500/10 blur-3xl"
      />
      <div
        aria-hidden="true"
        className="motion-float pointer-events-none absolute -right-20 bottom-10 size-56 rounded-full bg-sky-500/10 blur-3xl"
        style={{ animationDelay: "-4s" }}
      />
      <div className="relative mx-auto max-w-7xl px-4">
        <Reveal className="mb-4 flex items-baseline justify-between">
          <div>
            <p className="mb-3 text-xs font-semibold uppercase tracking-[.2em] text-coral-600 dark:text-coral-500">
              Handpicked for you
            </p>
            <h2 className="text-4xl font-semibold">Top Recommended</h2>
          </div>
          <Link
            href="/search"
            className="link-underline text-sm font-semibold text-brand-600"
          >
            View all stays <span aria-hidden="true">→</span>
          </Link>
        </Reveal>
        {failed ? (
          <p className="py-12 text-center text-sm text-ink-soft">
            Could not load stays. Please refresh the page.
          </p>
        ) : hotels.length === 0 ? (
          <p className="py-12 text-center text-sm text-ink-soft">
            No stays available right now.
          </p>
        ) : (
          <RevealList className="grid grid-cols-1 gap-5 sm:grid-cols-2 lg:grid-cols-4" itemClassName="h-full">
            {hotels.map((hotel) => (
              <RecommendationCardItem key={hotel.id} hotel={hotel} surface="home" />
            ))}
          </RevealList>
        )}
      </div>
    </section>
  );
}

export default Recommendation;
