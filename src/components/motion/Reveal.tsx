"use client";

import { useEffect, useRef } from "react";
import { observeInViewOnce } from "@/lib/motion/inView";

/**
 * Wraps content that animates on scroll-in. Sets `data-armed` on the
 * wrapper when it starts off screen (CSS's cue to show a "before"
 * state) and `data-inview` the first time it scrolls into view. The
 * attributes are written straight to the DOM — no React state — and
 * the server HTML always shows the final state.
 */
export function Reveal({
  children,
  className,
}: {
  children: React.ReactNode;
  className?: string;
}) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    return observeInViewOnce(el, {
      onArm: () => {
        el.dataset.armed = "";
      },
      onEnter: () => {
        el.dataset.inview = "";
      },
    });
  }, []);
  return (
    <div ref={ref} className={className}>
      {children}
    </div>
  );
}
