import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Cancellation policy",
  description: "How cancellations and refunds work on Sansaaric Stay.",
};

export default function CancellationPolicyPage() {
  return (
    <div className="mx-auto max-w-3xl px-4 py-12 md:py-16">
      <h1 className="text-balance text-4xl font-bold tracking-tight md:text-5xl">
        Cancellation policy
      </h1>
      <p className="mt-2 text-sm text-ink-soft">Last updated October 2026.</p>
      <div className="mt-8 space-y-8 text-sm leading-relaxed text-ink-soft md:text-base">
        <section>
          <h2 className="mb-2 text-lg font-bold text-ink">The standard policy</h2>
          <p>
            Unless a property states its own policy before you pay, this
            applies: cancel more than 48 hours before check-in for a refund
            of the stay total minus the service fee. Inside 48 hours the
            first night is non-refundable; remaining nights are refunded.
            No-shows are charged in full.
          </p>
        </section>
        <section>
          <h2 className="mb-2 text-lg font-bold text-ink">Property policies win</h2>
          <p>
            Some stays set stricter or friendlier terms. The policy shown on
            the booking page before payment always overrides this page for
            that booking.
          </p>
        </section>
        <section>
          <h2 className="mb-2 text-lg font-bold text-ink">How refunds arrive</h2>
          <p>
            Approved refunds return through the original payment method
            (eSewa, Khalti or card) within 7 working days. The service fee is
            never refundable.
          </p>
        </section>
        <section>
          <h2 className="mb-2 text-lg font-bold text-ink">Need to cancel?</h2>
          <p>
            Open the chat assistant or visit the{" "}
            <a href="/contact" className="font-semibold text-brand-700 hover:underline dark:text-brand-300">
              contact page
            </a>{" "}
            with your booking reference.
          </p>
        </section>
      </div>
    </div>
  );
}
