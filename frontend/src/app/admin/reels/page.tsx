import { redirect } from "next/navigation";

// Old URL kept for bookmarks; the page now lives at /admin/explore.
export default function AdminReelsPage() {
  redirect("/admin/explore");
}
