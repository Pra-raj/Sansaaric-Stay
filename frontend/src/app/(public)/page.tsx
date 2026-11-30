import Destination from "@/components/home/Destination";
import HeroSlideShow from "@/components/home/HeroSlideShow";
import Recommendation from "@/components/home/Recommendation";
import ReelsStrip from "@/components/home/ReelsStrip";

// Recommendation fetches live data — never bake it into the build.
export const dynamic = "force-dynamic";

export default function HomePage() {
  return (
    <div>
      <div aria-hidden="true" className="scroll-progress fixed inset-x-0 top-0 z-50" />
      <HeroSlideShow />
      <div aria-hidden="true" className="sections-divider" />
      <Recommendation />
      <div aria-hidden="true" className="sections-divider" />
      <ReelsStrip />
      <div aria-hidden="true" className="sections-divider" />
      <Destination />
    </div>
  );
}
