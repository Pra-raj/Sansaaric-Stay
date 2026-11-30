"use client";

import { useEffect, useRef, useState } from "react";
import { useAuth } from "@/lib/auth-context";
import { useAuthModal } from "@/lib/auth-modal-context";
import { useChat } from "@/lib/chat-context";
import { Button } from "@/components/ui/Button";
import { guestPriceLabel, hasHotelPrice } from "@/lib/hotel-price";
import type { Hotel } from "@/types";
import { useRouter } from "next/navigation";

export function HotelBookingAside({ hotel }: { hotel: Hotel }) {
  const router = useRouter();
  const { status } = useAuth();
  const { openLogin } = useAuthModal();
  const { open: openChat } = useChat();
  const loggedIn = status === "authenticated";
  const asideRef = useRef<HTMLElement | null>(null);
  const [stuck, setStuck] = useState(false);

  // Shadow only while the card is actually stuck. Scroll/resize stay passive
  // and are coalesced into one animation frame so this never fights scrolling.
  useEffect(() => {
    let frame = 0;
    const update = () => {
      frame = 0;
      const node = asideRef.current;
      if (!node) return;
      setStuck(node.getBoundingClientRect().top <= 96);
    };
    const onScroll = () => {
      if (frame === 0) frame = window.requestAnimationFrame(update);
    };
    update();
    window.addEventListener("scroll", onScroll, { passive: true });
    window.addEventListener("resize", onScroll, { passive: true });
    return () => {
      window.removeEventListener("scroll", onScroll);
      window.removeEventListener("resize", onScroll);
      if (frame !== 0) window.cancelAnimationFrame(frame);
    };
  }, []);

  function handleBookNow() {
    if (!loggedIn) {
      openLogin();
      return;
    }
    router.push(`/booking/${hotel.id}`);
  }

  return (
    <aside
      ref={asideRef}
      className={`h-fit space-y-4 rounded-card border border-border/10 bg-surface p-5 lg:sticky lg:top-24 ${
        stuck ? "sticky-shadow" : ""
      }`}
    >
      <p className="text-lg font-semibold">
        {guestPriceLabel(hotel.startingPrice)}
        {hasHotelPrice(hotel.startingPrice) && (
          <span className="text-sm font-normal text-ink-soft"> / night</span>
        )}
      </p>
      <Button
        fullWidth
        onClick={handleBookNow}
        disabled={status === "loading"}
      >
        {status === "loading"
          ? "Loading…"
          : loggedIn
            ? "Book now"
            : "Log in to book"}
      </Button>
      {status === "anonymous" && (
        <p className="text-xs text-ink-soft">
          Log in required to book — browsing is always free.
        </p>
      )}
      <button
        onClick={openChat}
        className="flex w-full items-center justify-center gap-1.5 rounded-full border border-brand-500 bg-surface px-4 py-3 text-center text-sm font-semibold text-brand-600 transition-colors hover:bg-brand-50"
      >
        💬 Ask about this stay
      </button>
    </aside>
  );
}
