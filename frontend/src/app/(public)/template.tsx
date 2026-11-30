"use client";

/**
 * A template remounts on navigation, so this one small class gives every
 * public route the same entrance fade. It wraps only page content, never the
 * persistent layout/nav, and is disabled by the global reduced-motion rules.
 */
export default function Template({ children }: { children: React.ReactNode }) {
  return <div className="anim-fade-in">{children}</div>;
}
