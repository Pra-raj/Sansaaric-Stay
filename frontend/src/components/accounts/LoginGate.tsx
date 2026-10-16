"use client";

import { CreditCard, Heart, Lock, Settings, Star } from "lucide-react";
import { Button } from "../ui/Button";
import { useAuthModal } from "@/lib/auth-modal-context";

const icons = {
  lock: Lock,
  heart: Heart,
  star: Star,
  card: CreditCard,
  settings: Settings,
};

export function LoginGate({
  icon,
  title,
  body,
}: {
  icon: keyof typeof icons;
  title: string;
  body?: string;
}) {
  const { openLogin } = useAuthModal();
  const Icon = icons[icon];
  return (
    <div className="mx-auto flex max-w-6xl flex-col items-center px-4 py-24 text-center">
      <span className="neo-sm mb-5 flex h-14 w-14 items-center justify-center rounded-full text-brand-700 dark:text-brand-300">
        <Icon className="h-6 w-6" aria-hidden="true" />
      </span>
      <h1 className="text-balance text-2xl font-bold tracking-tight md:text-3xl">
        {title}
      </h1>
      {body && (
        <p className="mt-2 max-w-sm text-sm leading-relaxed text-ink-soft">
          {body}
        </p>
      )}
      <Button className="mt-6" onClick={openLogin}>
        Log in
      </Button>
    </div>
  );
}
