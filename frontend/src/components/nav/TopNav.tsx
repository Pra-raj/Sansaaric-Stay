"use client";

import Link from "next/link";
import { Search } from "lucide-react";
import { Button } from "../ui/Button";
import { Avatar } from "../ui/Avatar";
import { useAuthModal } from "@/lib/auth-modal-context";
import { useAuth } from "@/lib/auth-context";
import { ThemeToggle } from "../ui/ThemeToggle";

const links = [
  {
    href: "/",
    label: "Home",
  },
  {
    href: "/search",
    label: "Search",
  },
  {
    href: "/reels",
    label: "Reels",
  },
  {
    href: "/account",
    label: "Bookings",
  },
];

// Header section
function TopNav() {
  const { openLogin, openSignup } = useAuthModal();
  const { isLoggedIn, user } = useAuth();
  return (
    <header className="sticky top-0 z-40 border-b border-border/60 bg-bg/90 backdrop-blur">
      <div className="mx-auto flex h-16 max-w-6xl items-center gap-3 px-4 sm:px-6 lg:gap-6">
        <Link
          href="/"
          className="shrink-0 font-display text-lg font-bold tracking-wide text-brand-700 dark:text-brand-300"
        >
          Sansaaric Stay
        </Link>

        <form action="/search" className="hidden flex-1 lg:block">
          <div className="neo-pressed relative flex max-w-sm items-center gap-2 rounded-full px-3.5 py-2 transition-shadow focus-within:shadow-[0_0_0_3px_var(--neo-ring)]">
            <Search aria-hidden className="size-4 shrink-0 text-brand-600" />
            <input
              name="q"
              type="text"
              placeholder="Search destinations, hotels.."
              aria-label="Search destinations and hotels"
              className="w-full bg-transparent text-sm text-ink outline-none placeholder:text-ink-soft"
            />
          </div>
        </form>

        <nav
          aria-label="Primary"
          className="hidden items-center gap-6 text-sm font-medium text-ink-soft lg:flex"
        >
          {links.map((l) => (
            <Link key={l.href} href={l.href} className="hover:text-link">
              {l.label}
            </Link>
          ))}
        </nav>

        <div className="ml-auto hidden shrink-0 items-center gap-3 lg:flex">
          {isLoggedIn && user ? (
            <Link href="/account" aria-label={`Your account, ${user.name}`}>
              <Avatar user={user} size={36} />
            </Link>
          ) : (
            <>
              <Button variant="ghost" onClick={openLogin}>
                Log in
              </Button>
              <Button variant="primary" onClick={openSignup}>
                Sign up
              </Button>
            </>
          )}
          <ThemeToggle />
        </div>

        <div className="ml-auto flex shrink-0 items-center lg:hidden">
          <ThemeToggle />
        </div>
      </div>
    </header>
  );
}

export default TopNav;
