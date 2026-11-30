"use client";

import {
  Children,
  isValidElement,
  useEffect,
  useRef,
  useState,
  type ElementType,
  type ReactNode,
} from "react";

type RevealVariant = "up" | "fade" | "scale" | "left" | "right";

interface RevealProps {
  children: ReactNode;
  /** Stagger delay in milliseconds. */
  delay?: number;
  className?: string;
  /** Element to render. Div by default. */
  as?: ElementType;
  /** Direction the content travels from. Defaults to the original fade-up. */
  variant?: RevealVariant;
}

const hiddenByVariant: Record<RevealVariant, string> = {
  up: "translate-y-4 opacity-0",
  fade: "opacity-0",
  scale: "scale-95 opacity-0",
  left: "-translate-x-4 opacity-0",
  right: "translate-x-4 opacity-0",
};

const shownByVariant: Record<RevealVariant, string> = {
  up: "translate-y-0 opacity-100",
  fade: "opacity-100",
  scale: "scale-100 opacity-100",
  left: "translate-x-0 opacity-100",
  right: "translate-x-0 opacity-100",
};

/**
 * Fades and lifts its children into view the first time they reach the
 * viewport. The observer is created once and disconnected after the reveal.
 *
 * Without IntersectionObserver the content is simply visible, and the
 * `@media (scripting: none)` rule in globals.css keeps it visible when
 * JavaScript is turned off.
 */
export function Reveal({
  children,
  delay = 0,
  className = "",
  as: Tag = "div",
  variant = "up",
}: RevealProps) {
  const ref = useRef<HTMLElement | null>(null);
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    const node = ref.current;
    if (typeof IntersectionObserver === "undefined" || !node) {
      setVisible(true);
      return;
    }
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          setVisible(true);
          observer.disconnect();
        }
      },
      { threshold: 0.15, rootMargin: "0px 0px -40px 0px" },
    );
    observer.observe(node);
    return () => observer.disconnect();
  }, []);

  return (
    <Tag
      ref={ref}
      style={visible && delay > 0 ? { transitionDelay: `${delay}ms` } : undefined}
      className={[
        "reveal transition-[opacity,transform,translate,scale] duration-700 ease-[var(--ease-out-expo)]",
        "motion-reduce:transition-none motion-reduce:opacity-100 motion-reduce:scale-100 motion-reduce:translate-x-0 motion-reduce:translate-y-0",
        visible ? shownByVariant[variant] : hiddenByVariant[variant],
        className,
      ]
        .join(" ")
        .trim()}
    >
      {children}
    </Tag>
  );
}

interface RevealListProps {
  children: ReactNode;
  className?: string;
  /** Applied to each individual reveal wrapper (grid item sizing, for example). */
  itemClassName?: string;
  as?: ElementType;
  variant?: RevealVariant;
  startDelay?: number;
  /** Delay between siblings in milliseconds. */
  step?: number;
  maxDelay?: number;
}

/** Wraps children in Reveal with 60 ms steps, capped so long lists stay snappy. */
export function RevealList({
  children,
  className = "",
  itemClassName = "",
  as: Tag = "div",
  variant = "up",
  startDelay = 0,
  step = 60,
  maxDelay = 600,
}: RevealListProps) {
  return (
    <Tag className={className}>
      {Children.toArray(children).map((child, index) => (
        <Reveal
          key={isValidElement(child) && child.key !== null ? child.key : index}
          delay={Math.min(startDelay + index * step, maxDelay)}
          variant={variant}
          className={itemClassName}
        >
          {child}
        </Reveal>
      ))}
    </Tag>
  );
}

export default Reveal;
