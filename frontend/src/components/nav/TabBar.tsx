"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { CalendarCheck2, Clapperboard, House, Search, UserRound } from "lucide-react";

const tabs = [
  { href: "/", label: "Home", icon: House },
  { href: "/search", label: "Search", icon: Search },
  { href: "/reels", label: "Reels", icon: Clapperboard },
  { href: "/account", label: "Bookings", icon: CalendarCheck2 },
  { href: "/account", label: "Profile", icon: UserRound },
];

function TabBar() {
  const pathname = usePathname();
  return (
    <nav
      aria-label="Mobile"
      className="fixed inset-x-0 bottom-0 z-40 flex border-t border-border/60 bg-bg/95 px-2 py-2 pb-[calc(0.5rem+env(safe-area-inset-bottom))] backdrop-blur lg:hidden"
    >
      {tabs.map((tab) => {
        const Icon = tab.icon;
        const active =
          tab.href === "/"
            ? pathname === "/"
            : pathname.startsWith(tab.href);
        const cell =
          "flex flex-1 flex-col items-center gap-1 rounded-full py-1.5 text-[10px] font-medium transition-colors";
        const tone = active
          ? "text-brand-700 dark:text-brand-300"
          : "text-ink-soft";
        return (
          <Link
            key={tab.label}
            href={tab.href}
            aria-current={active ? "page" : undefined}
            className={`${cell} ${tone} hover:text-brand-700 ${active ? "bg-brand-600/10" : ""}`}
          >
            <Icon className="h-5 w-5" strokeWidth={active ? 2.2 : 1.8} />
            <span>{tab.label}</span>
          </Link>
        );
      })}
    </nav>
  );
}

export default TabBar;
