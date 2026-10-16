import { ContactExperience } from "@/components/contact/ContactExperience";
import { Metadata } from "next";

export const metadata: Metadata = {
  title: "Contact us",
  description:
    "Message the Sansaaric Stay team about a trip, a booking, or listing your property.",
};

export default function ContactPage() {
  return (
    <div className="mx-auto max-w-7xl px-4 py-12 md:py-16">
      <div className="mb-8 max-w-3xl">
        <h1 className="text-balance text-4xl font-bold tracking-tight md:text-5xl">
          Talk to a human.
        </h1>
        <p className="mt-4 max-w-[62ch] text-base leading-relaxed text-ink-soft md:text-lg">
          Planning a trip, stuck on a booking, or listing a property? Send a
          message and it lands directly with our team.
        </p>
      </div>
      <ContactExperience />
    </div>
  );
}
