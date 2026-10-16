"use client";

import { useState } from "react";
import { CreditCard } from "lucide-react";
import { AccountSidebar } from "./AccountSidebar";
import { useAuth } from "@/lib/auth-context";
import { Button } from "../ui/Button";
import Input from "../ui/Input";
import { LoginGate } from "./LoginGate";

interface SavedCard {
  id: string;
  brand: string;
  last4: string;
  expMonth: string;
  expYear: string;
}

const savedCards: SavedCard[] = [
  { id: "pm-1", brand: "Visa", last4: "4242", expMonth: "12", expYear: "2027" },
  { id: "pm-2", brand: "Mastercard", last4: "1881", expMonth: "08", expYear: "2026" },
];

export function PaymentMethodsView() {
  const { isLoggedIn, user } = useAuth();
  const [cards, setCards] = useState<SavedCard[]>(savedCards);

  const [cardNumber, setCardNumber] = useState("");
  const [expiry, setExpiry] = useState("");
  const [cvc, setCvc] = useState("");
  const [error, setError] = useState("");

  if (!isLoggedIn || !user) {
    return (
      <LoginGate icon="card" title="Log in to manage payment methods" />
    );
  }

  function handleAddCard(e: React.FormEvent) {
    e.preventDefault();
    const digits = cardNumber.replace(/\s/g, "").replace(/\D/g, "");
    if (digits.length < 12) {
      setError("Enter a valid card number.");
      return;
    }
    if (!/^\d{2}\/\d{2}$/.test(expiry)) {
      setError("Enter expiry as MM/YY.");
      return;
    }
    const [mmStr, yyStr] = expiry.split("/");
    const mm = Number(mmStr);
    const yy = Number(yyStr);
    if (mm < 1 || mm > 12) {
      setError("Expiry month must be between 01 and 12.");
      return;
    }
    const now = new Date();
    const expDate = new Date(2000 + yy, mm); // first day of the month after expiry
    if (expDate <= now) {
      setError("Card has already expired.");
      return;
    }
    if (cvc.replace(/\D/g, "").length < 3) {
      setError("Enter a valid CVC.");
      return;
    }
    const brand = cardNumber.startsWith("4") ? "Visa" : "Mastercard";
    const newCard: SavedCard = {
      id: `pm-${Date.now()}`,
      brand,
      last4: digits.slice(-4),
      expMonth: mmStr,
      expYear: `20${yyStr}`,
    };
    setCards((prev) => [...prev, newCard]);
    setCardNumber("");
    setExpiry("");
    setCvc("");
    setError("");
  }

  function removeCard(id: string) {
    setCards((prev) => prev.filter((c) => c.id !== id));
  }

  return (
    <div className="mx-auto max-w-7xl px-4 py-8">
      <div className="grid grid-cols-1 gap-8 md:grid-cols-[220px_1fr]">
        <AccountSidebar user={user} />
        <div className="min-w-0">
          <h1 className="mb-4 text-2xl font-bold tracking-tight md:text-3xl">
            Payment methods
          </h1>

          <div className="mb-6 grid grid-cols-1 gap-4 sm:grid-cols-3">
            {(["eSewa", "Khalti", "Card"] as const).map((m) => (
              <div key={m} className="neo-sm rounded-card p-4">
                <p className="text-sm font-semibold">{m}</p>
                <p className="tnum mt-1 text-xs text-ink-soft">
                  {m === "Card"
                    ? `${cards.length} card${cards.length === 1 ? "" : "s"} on file`
                    : "Available at checkout"}
                </p>
              </div>
            ))}
          </div>

          <section className="neo-raised mb-6 rounded-card p-5">
            <h2 className="mb-4 font-bold">Saved cards</h2>
            {cards.length === 0 ? (
              <p className="text-sm text-ink-soft">No cards saved yet.</p>
            ) : (
              <div className="space-y-3">
                {cards.map((card) => (
                  <div
                    key={card.id}
                    className="flex items-center justify-between gap-3 rounded-field bg-bg p-4"
                  >
                    <div className="flex min-w-0 items-center gap-3">
                      <span
                        aria-hidden="true"
                        className="flex h-9 w-12 shrink-0 items-center justify-center rounded-md bg-brand-950 text-[10px] font-bold text-white"
                      >
                        <CreditCard className="h-4 w-4" />
                      </span>
                      <div className="min-w-0">
                        <p className="tnum truncate text-sm font-semibold">
                          {card.brand} •••• {card.last4}
                        </p>
                        <p className="tnum text-xs text-ink-soft">
                          Expires {card.expMonth}/{card.expYear.slice(2)}
                        </p>
                      </div>
                    </div>
                    <button
                      onClick={() => removeCard(card.id)}
                      className="shrink-0 text-sm font-medium text-red-600 hover:underline"
                    >
                      Remove
                    </button>
                  </div>
                ))}
              </div>
            )}
          </section>

          <section className="neo-raised rounded-card p-5">
            <h2 className="mb-4 font-bold">Add a card</h2>
            <form onSubmit={handleAddCard} className="space-y-4">
              <Input
                id="pm-card-number"
                label="Card number"
                value={cardNumber}
                onChange={(e) => setCardNumber(e.target.value)}
                placeholder="1234 5678 9012 3456"
                inputMode="numeric"
                error={!!error}
              />
              <div className="grid grid-cols-2 gap-4">
                <Input
                  id="pm-expiry"
                  label="Expiry (MM/YY)"
                  value={expiry}
                  onChange={(e) => setExpiry(e.target.value)}
                  placeholder="12/27"
                  error={!!error}
                />
                <Input
                  id="pm-cvc"
                  label="CVC"
                  value={cvc}
                  onChange={(e) => setCvc(e.target.value)}
                  placeholder="123"
                  inputMode="numeric"
                  error={!!error}
                />
              </div>
              {error && <p className="text-xs font-medium text-red-600">{error}</p>}
              <Button type="submit">Add card</Button>
              <p className="text-xs text-ink-soft">
                Demo only — no real payments are processed.
              </p>
            </form>
          </section>
        </div>
      </div>
    </div>
  );
}
