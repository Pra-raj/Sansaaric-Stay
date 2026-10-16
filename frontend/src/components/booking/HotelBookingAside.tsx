"use client";

import { useAuth } from "@/lib/auth-context";
import { useAuthModal } from "@/lib/auth-modal-context";
import { useChat } from "@/lib/chat-context";
import { MessageCircle } from "lucide-react";
import { Button } from "@/components/ui/Button";
import type { Hotel } from "@/types";
import { useRouter } from "next/navigation";

export function HotelBookingAside({ hotel }: { hotel: Hotel }) {
  const router = useRouter();
  const { isLoggedIn } = useAuth();
  const { openLogin } = useAuthModal();
  const { open: openChat } = useChat();

  function handleBookNow() {
    if (!isLoggedIn) {
      openLogin();
      return;
    }
    router.push(`/booking/${hotel.id}`);
  }

  return (
    <>
      <aside className="neo-raised h-fit space-y-4 rounded-card p-5 lg:sticky lg:top-24">
        <p className="tnum text-lg font-bold">
          NPR {hotel.startingPrice.toLocaleString()}
          <span className="text-sm font-normal text-ink-soft"> / night</span>
        </p>
        <Button fullWidth onClick={handleBookNow}>
          {isLoggedIn ? "Book now" : "Log in to book"}
        </Button>
        {!isLoggedIn && (
          <p className="text-xs leading-relaxed text-ink-soft">
            Log in required to book — browsing is always free.
          </p>
        )}
        <button
          onClick={openChat}
          className="neo-pressed neo-pressable flex w-full items-center justify-center gap-2 rounded-full px-4 py-3 text-center text-sm font-semibold text-brand-700 dark:text-brand-300"
        >
          <MessageCircle className="h-4 w-4" aria-hidden="true" />
          Ask about this stay
        </button>
      </aside>

      {/* Mobile sticky book bar. The page container carries extra bottom
          padding on mobile so this never covers the footer. */}
      <div className="fixed bottom-[calc(4.75rem+env(safe-area-inset-bottom))] left-4 right-24 z-40 lg:hidden">
        <div className="neo-raised flex items-center justify-between gap-3 rounded-full py-2 pl-5 pr-2">
          <p className="tnum min-w-0 text-sm font-bold leading-tight">
            NPR {hotel.startingPrice.toLocaleString()}
            <span className="block text-[11px] font-normal text-ink-soft">
              per night
            </span>
          </p>
          <Button onClick={handleBookNow} className="shrink-0 whitespace-nowrap !px-4 !py-2.5">
            {isLoggedIn ? "Book now" : "Log in to book"}
          </Button>
        </div>
      </div>
    </>
  );
}
