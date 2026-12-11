/**
 * Horizontal scroll wrapper for tables wider than their container on
 * small screens — the table scrolls inside its box instead of pushing
 * the whole page past the viewport. With `label`, the wrapper becomes a
 * keyboard-focusable landmark (role="region" + tabIndex) so keyboard
 * users can scroll it, matching the WAI-ARIA scrollable-region pattern.
 */
export function ScrollTable({
  children,
  label,
}: {
  children: React.ReactNode;
  label?: string;
}) {
  return (
    <div
      role={label ? "region" : undefined}
      aria-label={label}
      tabIndex={label ? 0 : undefined}
      className="max-w-full overflow-x-auto focus-visible:outline-2 focus-visible:outline-amber"
    >
      {children}
    </div>
  );
}
