import manifest from "../../public/seed/manifest.json";

// Sample photos and videos for test hotels.
// A manifest value is either a local slug (public/seed/<slug>/ with
// 1.jpg 2.jpg 3.jpg video.mp4) or an inline {images, video} entry.
// The live seed properties use hotlinked Creative Commons photos (Flickr /
// Wikimedia, mostly non-commercial licenses): fine for testing, replace with
// licensed or owned media before any commercial launch.
export interface HotelMedia {
  images: string[];
  video: string | null;
}

// Seed content carried frontend-side for test properties (the Hotel API has
// no tags/amenities/photos fields). Only Bhaktapur's details are verified;
// the rest are working placeholders the properties must confirm.
export interface HotelSeedExtras {
  tags: string[];
  amenities: string[];
}

type ManifestEntry = string | (HotelMedia & Partial<HotelSeedExtras>);

export function getSeedMedia(hotelName: string): HotelMedia | null {
  const entry = (manifest as Record<string, ManifestEntry>)[hotelName];
  if (!entry) return null;
  if (typeof entry !== "string") {
    return { images: entry.images, video: entry.video ?? null };
  }
  // To use your own: replace the files, keep the names (1.jpg 2.jpg 3.jpg video.mp4).
  return {
    images: [1, 2, 3].map((n) => `/seed/${entry}/${n}.jpg`),
    video: `/seed/${entry}/video.mp4`,
  };
}

export function getSeedExtras(hotelName: string): HotelSeedExtras {
  const entry = (manifest as Record<string, ManifestEntry>)[hotelName];
  if (!entry || typeof entry === "string") return { tags: [], amenities: [] };
  return { tags: entry.tags ?? [], amenities: entry.amenities ?? [] };
}

const DESTINATIONS = ["pokhara", "kathmandu", "nagarkot", "bandipur", "ghandruk", "chitwan", "lumbini"];

// Hotlinked CC photos for live seed destinations (same licensing note as above).
const DESTINATION_IMAGES: Record<string, string> = {
  kathmandu: "https://live.staticflickr.com/7471/16095442425_b350a13de2_b.jpg",
  bhaktapur: "https://live.staticflickr.com/7317/8732930191_b375b2dc75_b.jpg",
  panauti: "https://live.staticflickr.com/7272/7005303488_885aaa776e_b.jpg",
  dhulikhel: "https://live.staticflickr.com/3768/9172526888_639feb462a_b.jpg",
};

// Sample photo for a destination: remote URL first, then the local
// public/seed/destinations/<name>.jpg convention.
export function getDestinationImage(name: string): string | null {
  const key = name.trim().toLowerCase();
  if (DESTINATION_IMAGES[key]) return DESTINATION_IMAGES[key];
  return DESTINATIONS.includes(key) ? `/seed/destinations/${key}.jpg` : null;
}
