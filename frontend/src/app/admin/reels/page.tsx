import type { Metadata } from "next";
import { ReelsAdminView } from "@/components/admin/ReelsAdminView";

export const metadata: Metadata = { title: "Reels" };

export default function AdminReelsPage() {
  return <ReelsAdminView />;
}
