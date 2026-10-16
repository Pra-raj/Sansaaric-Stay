import Link from "next/link";
import { FacebookIcon, InstagramIcon, TikTokIcon } from "../icons/icons";

const columns = [
  {
    heading: "Explore",
    links: [
      {
        label: "Search Stays",
        href: "/search",
      },
      {
        label: "My Bookings",
        href: "/account",
      },
    ],
  },
  {
    heading: "Company",
    links: [
      {
        label: "About us",
        href: "/about",
      },
      {
        label: "Contact us",
        href: "/contact",
      },
      {
        label: "Terms",
        href: "/terms",
      },
      {
        label: "Privacy",
        href: "/privacy",
      },
    ],
  },
  {
    heading: "Hosts",
    links: [
      {
        label: "List your property",
        href: "/partner",
      },
    ],
  },
];

const socialLinks = [
  {
    label: "Facebook",
    href: "https://www.facebook.com/share/1FKDJxx47K/?mibextid=wwXIfr",
    icon: FacebookIcon,
  },
  {
    label: "Instagram",
    href: "https://www.instagram.com/sansaaric.stay?stkn=bGZwcXhmMXh2cWk=",
    icon: InstagramIcon,
  },
  {
    label: "TikTok",
    href: "https://www.tiktok.com/@sansaaric.stay?_r=1&_t=ZS-99a7XLQl2Zt",
    icon: TikTokIcon,
  },
];

//footer

export default function SiteFooter() {
  return (
    <footer className="border-t border-border/60 bg-surface px-6 pb-28 pt-12 lg:pb-12">
      <div className="mx-auto flex max-w-6xl flex-wrap justify-between gap-10">
        <div className="max-w-xs">
          <p className="font-display text-lg font-bold text-brand-700 dark:text-brand-300">
            Sansaaric Stay
          </p>
          <p className="mt-2 text-sm leading-relaxed text-ink-soft">
            Discover independently owned hotels, resorts, and homestays across
            Nepal through short video, then book online.
          </p>

          <div className="mt-4 flex gap-3">
            {socialLinks.map((s) => (
              <a
                key={s.label}
                href={s.href}
                aria-label={s.label}
                className="neo-sm neo-pressable flex h-9 w-9 items-center justify-center rounded-full text-ink-soft hover:text-brand-700"
              >
                <s.icon className="h-4 w-4" />
              </a>
            ))}
          </div>
        </div>
        <div className="flex flex-wrap gap-12">
          {columns.map((col) => (
            <div key={col.heading}>
              <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-ink-soft">
                {col.heading}
              </p>
              {col.links.map((link) => (
                <Link
                  key={link.href}
                  href={link.href}
                  className="block py-1 text-sm text-ink hover:text-brand-700 dark:hover:text-brand-300"
                >
                  {link.label}
                </Link>
              ))}
            </div>
          ))}
        </div>
      </div>
      <div className="mx-auto mt-12 max-w-6xl border-t border-border/60 pt-6">
        <p className="text-center text-xs text-ink-soft">
          &copy; {new Date().getFullYear()} Sansaaric Stay. All rights reserved.
        </p>
      </div>
    </footer>
  );
}
