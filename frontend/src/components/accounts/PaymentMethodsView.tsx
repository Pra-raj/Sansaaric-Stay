"use client";

import { AccountSidebar } from "./AccountSidebar";
import { useAuth } from "@/lib/auth-context";
import { useAuthModal } from "@/lib/auth-modal-context";
import { Button } from "../ui/Button";
import { Skeleton } from "../ui/Skeleton";

export function PaymentMethodsView() {
  const { status, user } = useAuth();
  const { openLogin } = useAuthModal();

  if (status === "loading") {
    return (
      <div className="mx-auto max-w-6xl px-4 py-8">
        <div className="grid grid-cols-1 gap-8 md:grid-cols-[220px_1fr]">
          <Skeleton className="h-48 rounded-card" />
          <div className="space-y-4">
            <Skeleton className="h-8 w-48" />
            <Skeleton className="h-40 rounded-card" />
          </div>
        </div>
      </div>
    );
  }

  if (status === "anonymous" || !user) {
    return (
      <div className="mx-auto flex max-w-6xl flex-col items-center px-4 py-24 text-center">
        <div className="mb-4 flex h-14 w-14 items-center justify-center rounded-full bg-brand-50 text-2xl">
          &#128179;
        </div>
        <h1 className="text-2xl font-bold">Log in to manage payment methods</h1>
        <Button className="mt-6" onClick={openLogin}>
          Log in
        </Button>
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-6xl px-4 py-8">
      <div className="grid grid-cols-1 gap-8 md:grid-cols-[220px_1fr]">
        <AccountSidebar user={user} />
        <div>
          <h1 className="mb-4 text-2xl font-bold">Payment methods</h1>
          <section className="rounded-card border border-dashed border-border bg-surface p-8 text-center">
            <p className="text-sm text-ink-soft">
              Online payment methods are coming soon.
            </p>
          </section>
        </div>
      </div>
    </div>
  );
}
