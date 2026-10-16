"use client";

import { useEffect } from "react";
import Link from "next/link";
import { TriangleAlert } from "lucide-react";

export default function GlobalError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  useEffect(() => {
    console.error(error);
  }, [error]);

  return (
    <div className="flex min-h-screen flex-col items-center justify-center bg-bg px-6 text-center">
      <span className="neo-sm mb-5 flex h-14 w-14 items-center justify-center rounded-full text-brand-700 dark:text-brand-300">
        <TriangleAlert className="h-6 w-6" aria-hidden="true" />
      </span>
      <p className="font-display text-lg font-bold text-brand-700 dark:text-brand-300">
        Sansaaric Stay
      </p>
      <h1 className="mt-2 text-2xl font-bold tracking-tight md:text-3xl">
        Something went wrong
      </h1>
      <p className="mt-2 max-w-sm text-sm leading-relaxed text-ink-soft">
        That&apos;s on us, not you. Try again, or head back to the homepage.
      </p>
      <div className="mt-6 flex flex-wrap justify-center gap-3">
        <button
          onClick={reset}
          className="btn-primary rounded-full bg-brand-600 px-5 py-2.5 text-sm font-semibold text-white hover:bg-brand-700"
        >
          Try again
        </button>
        <Link
          href="/"
          className="neo-pressed neo-pressable rounded-full px-5 py-2.5 text-sm font-semibold text-brand-700 dark:text-brand-300"
        >
          Go home
        </Link>
      </div>
    </div>
  );
}