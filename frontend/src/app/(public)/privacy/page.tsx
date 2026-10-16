import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Privacy policy",
  description: "How Sansaaric Stay collects, uses and protects your data.",
};

export default function PrivacyPage() {
  return (
    <div className="mx-auto max-w-3xl px-4 py-12 md:py-16">
      <h1 className="text-balance text-4xl font-bold tracking-tight md:text-5xl">
        Privacy policy
      </h1>
      <p className="mt-2 text-sm text-ink-soft">Last updated October 2026.</p>
      <div className="mt-8 space-y-8 text-sm leading-relaxed text-ink-soft md:text-base">
        <section>
          <h2 className="mb-2 text-lg font-bold text-ink">What we collect</h2>
          <p>
            Your name, email and phone number when you book or message us;
            booking details (dates, guests, property); and messages you send
            through chat or the contact form. We never see or store your full
            card number.
          </p>
        </section>
        <section>
          <h2 className="mb-2 text-lg font-bold text-ink">How we use it</h2>
          <p>
            To process bookings, send confirmations, answer messages and
            prevent fraud. Your contact details are shared with the property
            you book so the stay can reach you. Nothing is sold to third
            parties.
          </p>
        </section>
        <section>
          <h2 className="mb-2 text-lg font-bold text-ink">Your choices</h2>
          <p>
            Update your name and email in account settings, change
            notification preferences there, or ask us to delete your account
            and booking history at any time.
          </p>
        </section>
        <section>
          <h2 className="mb-2 text-lg font-bold text-ink">Contact</h2>
          <p>
            Privacy questions go through the{" "}
            <a href="/contact" className="font-semibold text-brand-700 hover:underline dark:text-brand-300">
              contact page
            </a>
            .
          </p>
        </section>
      </div>
    </div>
  );
}
