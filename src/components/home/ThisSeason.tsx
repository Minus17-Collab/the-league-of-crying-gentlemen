import { Fragment, type ReactNode } from "react";
import Link from "next/link";
import type { CurrentSeasonMatchup, CurrentSeasonSnapshot } from "@/lib/data/league";
import {
  firstName,
  formatSyncTime,
  gameStatus,
  playoffLineIndex,
  playoffTeamStatus,
  sortStandings,
  type GameStatus,
} from "@/lib/home/thisSeason";
import { formatRecord } from "@/lib/managers/summary";

const CARD =
  "flex flex-col overflow-hidden rounded-lg border border-gold-500/25 bg-gradient-to-br from-burgundy-800/60 via-charcoal-700 to-charcoal-800";

const CHIP: Record<GameStatus, string> = {
  final: "text-gold-400",
  in_progress: "text-ivory/60",
  upcoming: "text-ivory/40",
};

const CHIP_LABEL: Record<GameStatus, string> = {
  final: "Final",
  in_progress: "In progress",
  upcoming: "Upcoming",
};

function CardHeader({ eyebrow, title }: { eyebrow: string; title: string }) {
  return (
    <div className="border-b border-gold-500/15 px-4 pb-2 pt-3">
      <div className="text-[11px] font-medium uppercase tracking-[0.2em] text-gold-300/70">
        {eyebrow}
      </div>
      <h3 className="font-subheading text-lg text-ivory">{title}</h3>
    </div>
  );
}

function CardFooter({ href, children }: { href: string; children: ReactNode }) {
  return (
    <div className="mt-auto border-t border-gold-500/15 px-4 py-2 text-right">
      <Link
        href={href}
        className="text-sm text-gold-400 underline underline-offset-2 hover:text-amber max-md:inline-flex max-md:min-h-10 max-md:items-center"
      >
        {children}
      </Link>
    </div>
  );
}

function scoreOrDash(score: number | null, upcoming: boolean): string {
  if (upcoming || score == null) return "–";
  return score.toFixed(1);
}

function MatchupRow({
  matchup,
  label,
  isPlayoff,
}: {
  matchup: CurrentSeasonMatchup;
  /** "(9-4)" for regular season, "#3" for playoff weeks; "" if unknown. */
  label: (franchiseId: string) => string;
  isPlayoff: boolean;
}) {
  const status = gameStatus(matchup);
  const upcoming = status === "upcoming";
  const homeWon = status === "final" && (matchup.homeScore ?? 0) > (matchup.awayScore ?? 0);
  const awayWon = status === "final" && (matchup.awayScore ?? 0) > (matchup.homeScore ?? 0);
  return (
    <li
      data-testid="week-matchup"
      className="grid grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-center gap-2 px-4 py-2.5 text-sm"
    >
      <span className="flex min-w-0 items-baseline gap-1.5">
        {isPlayoff && (
          <span className="shrink-0 text-xs tabular-nums text-ivory/40">
            {label(matchup.homeFranchiseId)}
          </span>
        )}
        <Link
          href={`/managers/${matchup.homeFranchiseId}`}
          className="truncate text-ivory hover:text-amber hover:underline"
        >
          {firstName(matchup.homeManager)}
        </Link>
        {!isPlayoff && (
          <span className="shrink-0 text-xs tabular-nums text-ivory/50">
            {label(matchup.homeFranchiseId)}
          </span>
        )}
      </span>
      <span className="flex flex-col items-center gap-0.5">
        {upcoming ? (
          <span className="text-xs text-ivory/60">vs</span>
        ) : (
          <span className="tabular-nums text-ivory">
            <span className={homeWon ? "font-semibold text-gold-300" : ""}>
              {scoreOrDash(matchup.homeScore, upcoming)}
            </span>
            <span className="px-1 text-ivory/40">–</span>
            <span className={awayWon ? "font-semibold text-gold-300" : ""}>
              {scoreOrDash(matchup.awayScore, upcoming)}
            </span>
          </span>
        )}
        <span
          data-testid="matchup-chip"
          className={`text-[10px] font-medium uppercase tracking-wide ${CHIP[status]}`}
        >
          {CHIP_LABEL[status]}
        </span>
      </span>
      <span className="flex min-w-0 items-baseline justify-end gap-1.5 text-right">
        <Link
          href={`/managers/${matchup.awayFranchiseId}`}
          className="truncate text-ivory hover:text-amber hover:underline"
        >
          {firstName(matchup.awayManager)}
        </Link>
        <span className="shrink-0 text-xs tabular-nums text-ivory/50">
          {label(matchup.awayFranchiseId)}
        </span>
      </span>
    </li>
  );
}

/**
 * The home page's live-season section: the featured week's games next to
 * the live standings (regular season) or the playoff alive/eliminated
 * lists (postseason). A playoff week whose games have no bracket tags
 * yet (snapshot.playoffTagsMissing, H1b) renders exactly like the
 * regular season. Renders nothing itself -- the page skips it when
 * getCurrentSeasonSnapshot returns null (locked or placeholder season).
 */
export function ThisSeason({ snapshot }: { snapshot: CurrentSeasonSnapshot }) {
  const { year, week, status, roundLabel, regularWeeks, playoffTeams } = snapshot;
  const isPlayoff = status === "playoffs" && !snapshot.playoffTagsMissing;
  const sorted = sortStandings(snapshot.standings);
  const recordByFranchise = new Map(snapshot.standings.map((t) => [t.franchiseId, formatRecord(t)]));
  const seedByFranchise = new Map(
    snapshot.standings.map((t) => [t.franchiseId, t.playoffSeed]),
  );
  const rowLabel = isPlayoff
    ? (franchiseId: string) => {
        const seed = seedByFranchise.get(franchiseId);
        return seed != null ? `#${seed}` : "";
      }
    : (franchiseId: string) => recordByFranchise.get(franchiseId) ?? "";

  // The dashed divider belongs to a real regular-season week only: a
  // playoff week never shows it, tagged or not.
  const lineIndex = status === "regular" ? playoffLineIndex(sorted, playoffTeams) : null;
  const seedsSet = sorted.some((t) => t.playoffSeed != null);

  const bracketStatus = isPlayoff
    ? playoffTeamStatus(
        snapshot.winnersBracket.map((m) => ({
          week: m.week,
          isFinal: m.isFinal,
          homeFranchiseId: m.home?.franchiseId ?? null,
          awayFranchiseId: m.away?.franchiseId ?? null,
          homeScore: m.home?.score ?? null,
          awayScore: m.away?.score ?? null,
        })),
        week,
        regularWeeks,
        playoffTeams,
      )
    : null;
  const bySeed = (a: string, b: string) =>
    (seedByFranchise.get(a) ?? Number.MAX_SAFE_INTEGER) -
    (seedByFranchise.get(b) ?? Number.MAX_SAFE_INTEGER);
  const alive = bracketStatus ? [...bracketStatus.alive].sort(bySeed) : [];
  const eliminated = bracketStatus
    ? [...bracketStatus.eliminated].sort(
        (a, b) => b.weekOut - a.weekOut || bySeed(a.franchiseId, b.franchiseId),
      )
    : [];
  const teamByFranchise = new Map(snapshot.standings.map((t) => [t.franchiseId, t]));

  return (
    <section data-testid="this-season" className="flex flex-col gap-3">
      <div className="flex flex-col gap-0.5">
        <span className="text-xs uppercase tracking-widest text-ivory/50">{year} season</span>
        <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
          <h2 className="font-subheading text-lg text-gold-400">
            {roundLabel ?? `Week ${week}`}
          </h2>
          <span className="text-xs text-ivory/50">
            Updated {formatSyncTime(snapshot.lastSyncAt ?? new Date())}
          </span>
        </div>
      </div>

      <div className="grid gap-6 lg:grid-cols-2">
        <div data-testid="this-week-card" className={CARD}>
          <CardHeader eyebrow={roundLabel ?? `Week ${week}`} title="This week" />
          <ul data-tap-exempt className="flex flex-col divide-y divide-gold-500/10 py-1">
            {snapshot.matchups.map((m) => (
              <MatchupRow
                key={`${m.homeTeamId}-${m.awayTeamId}`}
                matchup={m}
                label={rowLabel}
                isPlayoff={isPlayoff}
              />
            ))}
          </ul>
          {snapshot.recapWeek != null && (
            <CardFooter href={`/recap/${year}/${snapshot.recapWeek}`}>
              Week {snapshot.recapWeek} recap →
            </CardFooter>
          )}
        </div>

        {isPlayoff ? (
          <div data-testid="season-side-card" className={CARD}>
            <CardHeader eyebrow="Postseason" title="Playoff bracket" />
            <div className="px-4 pt-2 text-[11px] font-medium uppercase tracking-[0.2em] text-ivory/50">
              Still alive
            </div>
            <ul data-tap-exempt className="flex flex-col divide-y divide-gold-500/10">
              {alive.map((franchiseId) => {
                const t = teamByFranchise.get(franchiseId);
                const seed = seedByFranchise.get(franchiseId);
                return (
                  <li
                    key={franchiseId}
                    data-testid="alive-row"
                    className="flex items-center gap-3 px-4 py-2 text-sm"
                  >
                    <span className="w-6 shrink-0 text-xs tabular-nums text-gold-300">
                      {seed != null ? `#${seed}` : "—"}
                    </span>
                    <Link
                      href={`/managers/${franchiseId}`}
                      className="min-w-0 flex-1 truncate text-ivory hover:text-amber hover:underline"
                    >
                      {t?.managerName ?? "Unknown"}
                    </Link>
                  </li>
                );
              })}
            </ul>
            {eliminated.length > 0 && (
              <>
                <div className="px-4 pt-3 text-[11px] font-medium uppercase tracking-[0.2em] text-ivory/50">
                  Eliminated
                </div>
                <ul data-tap-exempt className="flex flex-col divide-y divide-gold-500/10">
                  {eliminated.map(({ franchiseId, round }) => {
                    const t = teamByFranchise.get(franchiseId);
                    const seed = seedByFranchise.get(franchiseId);
                    return (
                      <li
                        key={franchiseId}
                        data-testid="eliminated-row"
                        className="flex items-center gap-3 px-4 py-2 text-sm"
                      >
                        <span className="w-6 shrink-0 text-xs tabular-nums text-ivory/40">
                          {seed != null ? `#${seed}` : "—"}
                        </span>
                        <Link
                          href={`/managers/${franchiseId}`}
                          className="min-w-0 flex-1 truncate text-ivory/70 hover:text-amber hover:underline"
                        >
                          {t?.managerName ?? "Unknown"}
                        </Link>
                        <span className="shrink-0 text-xs text-ivory/45">Out in {round}</span>
                      </li>
                    );
                  })}
                </ul>
              </>
            )}
            <CardFooter href={`/history/${year}#playoffs`}>Full bracket →</CardFooter>
          </div>
        ) : (
          <div data-testid="season-side-card" className={CARD}>
            <CardHeader eyebrow="Regular season" title="Standings" />
            <ol data-tap-exempt className="flex flex-col divide-y divide-gold-500/10">
              {sorted.map((t, i) => (
                <Fragment key={t.teamId}>
                  {lineIndex != null && i === lineIndex && (
                    <li
                      data-testid="playoff-line"
                      className="flex items-center gap-2 px-4 py-1.5"
                    >
                      <span className="h-px flex-1 border-t border-dashed border-gold-500/60" />
                      <span className="text-[10px] font-medium uppercase tracking-[0.25em] text-gold-400/80">
                        Playoff line
                      </span>
                      <span className="h-px flex-1 border-t border-dashed border-gold-500/60" />
                    </li>
                  )}
                  <li
                    data-testid="standings-row"
                    className="flex items-center gap-3 px-4 py-2 text-sm"
                  >
                    <span className="w-6 shrink-0 text-right text-xs tabular-nums text-ivory/40">
                      {seedsSet && t.playoffSeed != null ? `#${t.playoffSeed}` : i + 1}
                    </span>
                    <Link
                      href={`/managers/${t.franchiseId}`}
                      className="min-w-0 flex-1 truncate text-ivory hover:text-amber hover:underline"
                    >
                      {t.managerName}
                    </Link>
                    <span className="shrink-0 tabular-nums text-ivory/75">
                      {formatRecord(t)}
                    </span>
                    <span className="w-16 shrink-0 text-right tabular-nums text-ivory/75">
                      {t.pointsFor.toFixed(1)}
                    </span>
                  </li>
                </Fragment>
              ))}
            </ol>
            <p className="px-4 pb-1 pt-2 text-xs text-ivory/50">
              Ordered by record, then points for. Not official seeding until the season ends.
            </p>
            {snapshot.playoffTagsMissing && (
              <p
                data-testid="playoff-tags-note"
                className="px-4 pb-1 text-xs text-ivory/50"
              >
                Playoff tags not synced yet
              </p>
            )}
            <CardFooter href={`/history/${year}`}>Full standings →</CardFooter>
          </div>
        )}
      </div>
    </section>
  );
}
