import type { InputHTMLAttributes } from "react";

interface InputProps extends InputHTMLAttributes<HTMLInputElement> {
  label: string;
  error?: boolean;
}

function Input({ label, id, className = "", error, ...props }: InputProps) {
  return (
    <div className="flex w-full min-w-0 flex-col gap-1.5">
      <label
        htmlFor={id}
        className="text-xs font-semibold uppercase tracking-wide text-ink-soft"
      >
        {label}
      </label>
      <input
        id={id}
        className={[
          "neo-pressed w-full min-w-0 rounded-field border-2 border-transparent px-4 py-2.5 text-sm text-ink outline-none transition-shadow placeholder:text-ink-soft focus:border-brand-500/60",
          error ? "border-red-500/70" : "",
          className,
        ].join(" ")}
        {...props}
      />
    </div>
  );
}

export default Input;