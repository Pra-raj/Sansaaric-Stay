import { getHotels } from "@/lib/api-client";
import DestinationCard from "@/components/home/DestinationCard";

const destinations = ["Kathmandu", "Bhaktapur", "Panauti", "Dhulikhel"];

export default async function Destination() {
  const hotels = await getHotels();
  const tiles = destinations
    .map((name) => ({
      id: name.toLowerCase(),
      name,
      hotelCount: hotels.filter((h) =>
        h.location.toLowerCase().includes(name.toLowerCase()),
      ).length,
    }))
    .filter((d) => d.hotelCount > 0);
  if (tiles.length === 0) return null;

  return (
    <section className="pb-16 md:pb-20">
      <div className="mx-auto max-w-7xl px-4">
        <h2 className="mb-8 text-3xl font-bold tracking-tight md:text-4xl">
          Top destinations
        </h2>
        <div className="grid grid-cols-2 gap-6 lg:grid-cols-4">
          {tiles.map((d, i) => (
            <div
              key={d.id}
              className="reveal"
              style={{ "--reveal-delay": `${i * 80}ms` } as React.CSSProperties}
            >
              <DestinationCard destination={d} />
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}
