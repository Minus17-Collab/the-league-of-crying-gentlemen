import Link from "next/link";
import type { SeasonFormat } from "@/lib/data/league";

/** The 2023 season ran under different rules and is kept apart from
 * all-time records; the History pages badge it as the founding season. */
export const FOUNDING_SEASON = 2023;

export type SeasonStatus = "final" | "in-progress" | "founding";

const STATUS_STYLE: Record<SeasonStatus, { label: string; className: string }> = {
  final: { label: "Final", className: "border-gold-500/60 bg-gold-500/15 text-gold-300" },
  "in-progress": {
    label: "In progress",
    className: "border-emerald-400/50 bg-emerald-400/10 text-emerald-300",
  },
  founding: { label: "Founding season", className: "border-amber/60 bg-amber/10 text-amber" },
};

export function SeasonStatusPill({ status }: { status: SeasonStatus }) {
  const { label, className } = STATUS_STYLE[status];
  return (
    <span
      className={`season-status inline-flex w-fit items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs font-medium tracking-wide ${className}`}
    >
      {status === "in-progress" && (
        <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-emerald-300" aria-hidden="true" />
      )}
      {label}
    </span>
  );
}

/** Short facts about a season's format, shown as chips. */
export function formatChips(format: SeasonFormat | null): string[] {
  if (!format) return [];
  const chips = [
    `${format.teamCount} teams`,
    `${format.matchupPeriodCount} regular-season weeks`,
    `${format.playoffTeamCount} playoff spots`,
  ];
  if (format.divisions.length > 1) {
    chips.push(`Divisions: ${format.divisions.map((d) => d.name).join(" / ")}`);
  }
  if (format.draftType) chips.push(`${format.draftType.toLowerCase()} draft`);
  chips.push(`${format.keeperCount ?? 0} keepers`);
  return chips;
}

export function FormatChips({ chips }: { chips: string[] }) {
  if (chips.length === 0) return null;
  return (
    <ul className="format-chips flex flex-wrap gap-2" aria-label="Season format">
      {chips.map((chip) => (
        <li
          key={chip}
          className="rounded-full border border-gold-500/25 bg-charcoal-700 px-3 py-1 text-xs text-ivory/80 first-letter:uppercase"
        >
          {chip}
        </li>
      ))}
    </ul>
  );
}

/**
 * Top of a season page: breadcrumb, title, status, previous/next season
 * links and the format chips. `seasons` is every season year, any order.
 */
export function SeasonHeader({
  year,
  seasons,
  status,
  chips,
}: {
  year: number;
  seasons: number[];
  status: SeasonStatus;
  chips: string[];
}) {
  const sorted = [...seasons].sort((a, b) => a - b);
  const i = sorted.indexOf(year);
  const prev = i > 0 ? sorted[i - 1] : null;
  const next = i >= 0 && i < sorted.length - 1 ? sorted[i + 1] : null;

  return (
    <header className="season-header flex flex-col gap-4 border-b border-gold-500/20 pb-6">
      <nav aria-label="Breadcrumb" className="text-xs text-ivory/60">
        <Link href="/history" className="hover:text-amber max-md:inline-flex max-md:min-h-10 max-md:items-center">
          History
        </Link>
        <span aria-hidden="true" className="mx-2">
          /
        </span>
        <span aria-current="page" className="text-ivory/80">
          {year}
        </span>
      </nav>
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex flex-wrap items-center gap-4">
          <h1 className="font-heading text-4xl tracking-wide text-gold-300">{year} Season</h1>
          <SeasonStatusPill status={status} />
        </div>
        <nav aria-label="Other seasons" className="season-pager flex items-center gap-2 text-sm">
          {prev !== null ? (
            <Link
              href={`/history/${prev}`}
              className="rounded-md border border-gold-500/30 px-3 py-1.5 text-ivory/80 transition hover:border-gold-400 hover:text-gold-300 max-md:inline-flex max-md:min-h-10 max-md:items-center"
            >
              ← {prev}
            </Link>
          ) : null}
          {next !== null ? (
            <Link
              href={`/history/${next}`}
              className="rounded-md border border-gold-500/30 px-3 py-1.5 text-ivory/80 transition hover:border-gold-400 hover:text-gold-300 max-md:inline-flex max-md:min-h-10 max-md:items-center"
            >
              {next} →
            </Link>
          ) : null}
        </nav>
      </div>
      <FormatChips chips={chips} />
    </header>
  );
}
