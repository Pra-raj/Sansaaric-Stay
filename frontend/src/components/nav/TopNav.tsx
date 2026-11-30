"use client";

import Link from "next/link";
import { useRouter, usePathname } from "next/navigation";
import { useState } from "react";
import { Compass, Search } from "lucide-react";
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
    href: "/explore",
    label: "Explore",
  },
  {
    href: "/account",
    label: "Bookings",
  },
];

// Header section
function TopNav() {
  const { openLogin, openSignup } = useAuthModal();
  const { isLoggedIn, isLoading, isAdmin, user, logOut } = useAuth();
  const router = useRouter();
  const pathname = usePathname();
  const [query, setQuery] = useState("");

  // Client-side navigation: the page (and the login state) is not reloaded.
  function handleSearch(e: React.FormEvent) {
    e.preventDefault();
    const q = query.trim();
    router.push(q ? `/search?q=${encodeURIComponent(q)}` : "/search");
  }

  function handleLogOut() {
    logOut();
    router.push("/");
  }

  return (
    <header className="sticky top-0 z-40 border-b border-brand-100 bg-surface/95 backdrop-blur">
      <div className="mx-auto flex max-w-6xl items-center gap-3 px-4 py-3.5 sm:px-6 lg:gap-6">
        <Link
          href="/"
          className="shrink-0 text-lg font-bold tracking-wide text-brand-700"
        >
          Sansaaric Stay
        </Link>

        <form onSubmit={handleSearch} className="hidden flex-1 lg:block">
          <div className="relative flex max-w-sm items-center gap-2 rounded-full border border-brand-100 bg-bg px-3.5 py-2 transition-colors focus-within:border-brand-500 focus-within:ring-2 focus-within:ring-brand-100">
            <Search aria-hidden className="size-4 text-brand-600" />
            <input
              name="q"
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search destinations, hotels.."
              aria-label="Search destinations and hotels"
              className="w-full bg-transparent text-sm outline-none placeholder:text-ink-soft"
            />
          </div>
        </form>

        <nav className="hidden items-center gap-6 text-sm font-medium text-ink-soft lg:flex">
          {links.map((l) => {
            const active = l.href === "/explore" && pathname.startsWith("/explore");
            return (
              <Link
                key={l.href}
                href={l.href}
                aria-current={active ? "page" : undefined}
                className={`inline-flex items-center gap-1.5 hover:text-link ${
                  active ? "text-brand-700 underline underline-offset-4" : ""
                }`}
              >
                {l.href === "/explore" && <Compass aria-hidden className="size-4" />}
                {l.label}
              </Link>
            );
          })}
        </nav>

        <div className="hidden shrink-0 items-center gap-3 lg:flex">
          {isLoading ? (
            <div
              className="size-9 rounded-full bg-ink/10"
              aria-hidden
            />
          ) : isLoggedIn && user ? (
            <>
              <Link href="/account" aria-label={`Your account, ${user.name}`}>
                <Avatar user={user} size={36} />
              </Link>
              {isAdmin && (
                <Link
                  href="/admin"
                  className="text-sm font-medium text-ink-soft hover:text-link"
                >
                  Admin panel
                </Link>
              )}
              <Button variant="ghost" onClick={handleLogOut}>
                Log out
              </Button>
            </>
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
      </div>
    </header>
  );
}

export default TopNav;
