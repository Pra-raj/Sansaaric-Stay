import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Terms of service",
  description: "The terms for booking stays through Sansaaric Stay.",
};

export default function TermsPage() {
  return (
    <div className="mx-auto max-w-3xl px-4 py-12 md:py-16">
      <h1 className="text-balance text-4xl font-bold tracking-tight md:text-5xl">
        Terms of service
      </h1>
      <p className="mt-2 text-sm text-ink-soft">Last updated October 2026.</p>
      <div className="mt-8 space-y-8 text-sm leading-relaxed text-ink-soft md:text-base">
        <section>
          <h2 className="mb-2 text-lg font-bold text-ink">Booking with us</h2>
          <p>
            When you book through Sansaaric Stay you buy the stay directly from
            the property: the hotel, villa or homestay sets its own prices,
            house rules and availability. We handle the booking, the payment
            and your confirmation.
          </p>
        </section>
        <section>
          <h2 className="mb-2 text-lg font-bold text-ink">Prices and payment</h2>
          <p>
            All prices are shown in Nepalese rupees and include taxes unless
            stated otherwise. A service fee is shown separately before you pay.
            Payment is taken at booking through eSewa, Khalti or card.
          </p>
        </section>
        <section>
          <h2 className="mb-2 text-lg font-bold text-ink">Cancellations</h2>
          <p>
            Each property sets its own cancellation policy, shown before you
            pay. Unless the policy says otherwise, cancelling more than 48
            hours before check-in refunds the stay total minus the service
            fee. Inside 48 hours the first night is non-refundable.
          </p>
        </section>
        <section>
          <h2 className="mb-2 text-lg font-bold text-ink">Your account</h2>
          <p>
            You are responsible for keeping your login details safe and for
            giving accurate guest information. One review per completed stay.
          </p>
        </section>
        <section>
          <h2 className="mb-2 text-lg font-bold text-ink">Contact</h2>
          <p>
            Questions about these terms? Reach us through the{" "}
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
