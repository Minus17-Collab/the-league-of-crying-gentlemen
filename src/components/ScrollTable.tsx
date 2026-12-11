"use client";

/**
 * Horizontal scroll wrapper for tables wider than their container on
 * small screens — the table scrolls inside its box instead of pushing
 * the whole page past the viewport. With `label`, the wrapper becomes a
 * keyboard-focusable landmark (role="region" + tabIndex) so keyboard
 * users can scroll it, matching the WAI-ARIA scrollable-region pattern.
 */
import { useEffect, useRef, useState } from "react";

export function ScrollTable({
  children,
  label,
  fade = false,
  fadeFromClassName = "from-charcoal-700",
  wrapperClassName,
  fadeClassName,
  className,
}: {
  children: React.ReactNode;
  label?: string;
  fade?: boolean;
  fadeFromClassName?: string;
  /** Classes for the fade's positioned wrapper — callers pass their bleed
   * margins here (e.g. "-mx-6") so the fade lands on the box's visible right
   * edge instead of sitting inside it. */
  wrapperClassName?: string;
  /** Positioning/shape for the fade div, replacing the default
   * "inset-y-0 right-0" — e.g. "inset-y-px right-px rounded-r-xl" keeps the
   * fade inside a rounded bordered box. */
  fadeClassName?: string;
  className?: string;
}) {
  const boxRef = useRef<HTMLDivElement>(null);
  const [hasMoreRight, setHasMoreRight] = useState(false);

  useEffect(() => {
    if (!fade) return;
    const box = boxRef.current;
    if (!box) return;
    const update = () => {
      setHasMoreRight(box.scrollLeft + box.clientWidth < box.scrollWidth - 1);
    };
    box.addEventListener("scroll", update, { passive: true });
    const observer = new ResizeObserver(update);
    observer.observe(box);
    Array.from(box.children).forEach((child) => observer.observe(child));
    return () => {
      box.removeEventListener("scroll", update);
      observer.disconnect();
    };
  }, [fade]);

  const box = (
    <div
      ref={boxRef}
      role={label ? "region" : undefined}
      aria-label={label}
      tabIndex={label ? 0 : undefined}
      data-testid="scroll-table"
      className={`overflow-x-auto focus-visible:outline-2 focus-visible:outline-amber ${className ?? "max-w-full"}`}
    >
      {children}
    </div>
  );

  if (!fade) return box;

  return (
    <div className={`relative${wrapperClassName ? ` ${wrapperClassName}` : ""}`}>
      {box}
      <div
        data-testid="scroll-fade-right"
        aria-hidden="true"
        className={`pointer-events-none absolute ${fadeClassName ?? "inset-y-0 right-0"} z-20 w-8 bg-gradient-to-l ${fadeFromClassName} to-transparent${hasMoreRight ? "" : " hidden"}`}
      />
    </div>
  );
}
