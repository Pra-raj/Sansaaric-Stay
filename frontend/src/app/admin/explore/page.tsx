import type { Metadata } from "next";
import { ReelsAdminView } from "@/components/admin/ReelsAdminView";

export const metadata: Metadata = { title: "Explore" };

export default function AdminExplorePage() {
  return <ReelsAdminView />;
}
