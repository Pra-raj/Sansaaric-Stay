import { Check } from "lucide-react";

const steps = ["Trip details", "Guest info", "Payment", "Confirmation"];

export default function StepIndicator({ current }: { current: number }) {
  return (
    <ol className="flex flex-wrap items-center gap-y-2 text-xs font-semibold">
      {steps.map((step, i) => {
        const stepNumber = i + 1;
        const state =
          stepNumber < current
            ? "done"
            : stepNumber === current
              ? "now"
              : "upcoming";
        return (
          <li key={step} className="flex items-center gap-2">
            <span
              aria-hidden="true"
              className={[
                "tnum flex h-7 w-7 items-center justify-center rounded-full",
                state === "done" &&
                  "bg-brand-600 text-white shadow-[inset_2px_2px_5px_rgb(0_0_0/0.3)]",
                state === "now" && "btn-primary bg-brand-600 text-white",
                state === "upcoming" && "neo-pressed text-ink-soft",
              ]
                .filter(Boolean)
                .join(" ")}
            >
              {state === "done" ? (
                <Check className="h-3.5 w-3.5" strokeWidth={3} />
              ) : (
                stepNumber
              )}
            </span>

            <span
              className={state === "upcoming" ? "text-ink-soft" : "text-ink"}
              aria-current={state === "now" ? "step" : undefined}
            >
              {step}
            </span>
            {stepNumber < steps.length && (
              <span className="mx-2 h-px w-6 bg-ink/15" aria-hidden="true" />
            )}
          </li>
        );
      })}
    </ol>
  );
}
