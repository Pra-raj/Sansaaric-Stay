"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { Compass, MessageCircle } from "lucide-react";
import { useChat } from "@/lib/chat-context";
import { ThemeToggle } from "../ui/ThemeToggle";
import {
  HomeIcon,
  ProfileIcon,
  SearchIcon,
} from "../icons/icons";

const tabs = [
  { href: "/", label: "Home", icon: HomeIcon },
  { href: "/search", label: "Search", icon: SearchIcon },
  { href: "/explore", label: "Explore", icon: Compass },
  { href: "/account", label: "Account", icon: ProfileIcon },
];

const cell =
  "flex min-h-11 flex-1 flex-col items-center justify-center gap-1 text-white/60 transition-colors hover:text-white";

function TabBar() {
  const pathname = usePathname();
  const { isOpen: chatOpen, open: openChat } = useChat();

  return (
    <nav className="fixed inset-x-0 bottom-0 z-40 flex items-stretch border-t border-white/10 bg-black/90 py-2 pb-[calc(0.5rem+env(safe-area-inset-bottom))] backdrop-blur lg:hidden">
      {tabs.map((tab) => {
        const Icon = tab.icon;
        const onRoute =
          tab.href === "/"
            ? pathname === "/"
            : pathname === tab.href || pathname.startsWith(`${tab.href}/`);
        const active = !chatOpen && onRoute;
        return (
          <Link
            key={tab.href}
            href={tab.href}
            aria-current={active ? "page" : undefined}
            className={`${cell} ${active ? "text-white" : ""}`}
          >
            <Icon className="h-5 w-5" />
            <span className="text-[10px] font-medium">{tab.label}</span>
          </Link>
        );
      })}
      <button
        type="button"
        onClick={openChat}
        aria-label="Open Chat"
        aria-pressed={chatOpen}
        className={`${cell} ${chatOpen ? "text-white" : ""}`}
      >
        <MessageCircle className="h-5 w-5" />
        <span className="text-[10px] font-medium">Chat</span>
      </button>
      <div className="flex min-h-11 flex-1 items-center justify-center">
        <ThemeToggle inverse />
      </div>
    </nav>
  );
}

export default TabBar;
