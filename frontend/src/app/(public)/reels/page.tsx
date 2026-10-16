import { getHotels } from "@/lib/api-client";
import { getSeedMedia } from "@/lib/seed-media";
import { VideoFeed } from "@/components/video-feed/VideoFeed";
import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Reels",
  description: "Watch short videos of stays across Nepal, then book the one you love.",
};

export default async function ReelsPage() {
  const hotels = await getHotels();
  const withVideo = hotels.filter((h) => getSeedMedia(h.name)?.video);

  if (withVideo.length === 0) {
    return (
      <div className="mx-auto flex max-w-7xl flex-col items-center px-4 py-24 text-center">
        <h1 className="text-2xl font-bold tracking-tight md:text-3xl">
          Reels are coming soon
        </h1>
        <p className="mt-2 max-w-sm text-sm leading-relaxed text-ink-soft">
          Property videos are on their way. Browse stays instead.
        </p>
      </div>
    );
  }

  return (
    <div className="-mb-20 md:mb-0">
      <h1 className="sr-only">Stay reels</h1>
      <VideoFeed hotels={withVideo} />
    </div>
  );
}
