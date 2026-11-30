import { redirect } from "next/navigation";

// Old URL kept for bookmarks; the page now lives at /explore.
export default function ReelsPage() {
  redirect("/explore");
}
