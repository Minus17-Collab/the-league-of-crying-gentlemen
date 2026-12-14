"use client";

import { useEffect, useRef } from "react";
import {
  easeOutCubic,
  formatCountFrame,
  parseCountable,
} from "@/lib/motion/countable";
import { observeInViewOnce } from "@/lib/motion/inView";

/**
 * Counts a stat/record value up from zero the first time it scrolls
 * into view. The rendered HTML always contains the real number; the
 * animation writes `textContent` directly (no React state) so a
 * mid-count frame never becomes React's idea of the DOM. Values
 * `parseCountable` rejects (records like "41-29", grades like "A+",
 * "—") and real zeroes stay static.
 */
export function CountUp({
  value,
  durationMs = 1200,
}: {
  value: string;
  durationMs?: number;
}) {
  const ref = useRef<HTMLSpanElement>(null);

  useEffect(() => {
    const span = ref.current;
    const c = parseCountable(value);
    if (!span || c === null || c.value === 0) return;

    let armed = false;
    let frame = 0;

    const stopObserving = observeInViewOnce(span, {
      onArm: () => {
        armed = true;
        // Pin the box to its final width so counting never shifts layout.
        const { width } = span.getBoundingClientRect();
        span.style.minWidth = `${width}px`;
        frame = requestAnimationFrame(() => {
          span.textContent = formatCountFrame(c, 0);
        });
      },
      onEnter: () => {
        if (!armed) return;
        const start = performance.now();
        const tick = (now: number) => {
          const t = Math.min(1, (now - start) / durationMs);
          if (t >= 1) {
            span.textContent = value;
            span.dataset.countupDone = "";
            return;
          }
          span.textContent = formatCountFrame(c, easeOutCubic(t));
          frame = requestAnimationFrame(tick);
        };
        frame = requestAnimationFrame(tick);
      },
    });

    return () => {
      stopObserving();
      cancelAnimationFrame(frame);
      span.textContent = value;
    };
  }, [value, durationMs]);

  return (
    <span data-countup ref={ref} className="inline-block">
      {value}
    </span>
  );
}
