import { ACCOLADES, type AccoladeCounts } from "@/lib/accolades";

/**
 * A manager's accolades as small icon badges with counts. Renders
 * nothing for a zero count, and nothing at all for a manager with none.
 */
export function AccoladeBadges({
  counts,
  size = "md",
}: {
  counts: AccoladeCounts;
  size?: "sm" | "md";
}) {
  const earned = ACCOLADES.filter((a) => counts[a.key] > 0);
  if (earned.length === 0) return null;
  const pad = size === "sm" ? "px-2 py-0.5 text-xs" : "px-3 py-1 text-sm";
  return (
    <ul className="accolade-badges flex flex-wrap justify-center gap-2">
      {earned.map((a) => {
        const n = counts[a.key];
        return (
          <li
            key={a.key}
            title={`${a.title}: ${n}. ${a.description}`}
            className={`inline-flex items-center gap-1.5 rounded-full border font-semibold tabular-nums ${pad} ${
              a.shame
                ? "border-burgundy-400/40 bg-burgundy-600/25 text-burgundy-100"
                : "foil border-gold-500/40 bg-gold-500/15 text-gold-200"
            }`}
          >
            <span aria-hidden="true">{a.icon}</span>
            <span aria-hidden="true">{n}</span>
            {/* Text for screen readers, also read as part of a surrounding link's name. */}
            <span className="sr-only">
              {a.title}: {n}.
            </span>
          </li>
        );
      })}
    </ul>
  );
}
