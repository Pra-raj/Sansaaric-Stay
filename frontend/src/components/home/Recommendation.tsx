import { ArrowRight } from "lucide-react";
import { getRecommendations } from "@/lib/api-client";
import RecommendationCardItem from "../search/RecommendationCard";
import Link from "next/link";

async function Recommendation() {
  const hotels = await getRecommendations(4);

  return (
    <section className="py-16 md:py-20">
      <div className="mx-auto max-w-7xl px-4">
        <div className="mb-8 flex items-end justify-between gap-4">
          <h2 className="text-3xl font-bold tracking-tight md:text-4xl">
            Top recommended
          </h2>
          <Link
            href="/search"
            className="inline-flex shrink-0 items-center gap-1.5 text-sm font-semibold text-brand-700 hover:underline dark:text-brand-300"
          >
            View all stays
            <ArrowRight className="h-4 w-4" aria-hidden="true" />
          </Link>
        </div>
        <div className="grid grid-cols-1 gap-6 sm:grid-cols-2 lg:grid-cols-4">
          {hotels.map((hotel, i) => (
            <div
              key={hotel.id}
              className="reveal"
              style={{ "--reveal-delay": `${i * 80}ms` } as React.CSSProperties}
            >
              <RecommendationCardItem
                hotel={hotel}
                list={hotels.map((h) => h.id).join(",")}
              />
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}

export default Recommendation;
