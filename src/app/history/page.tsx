import Link from "next/link";
import type { Metadata } from "next";
import {
  getSeasons,
  getFormat,
  getStandings,
  getMostRecentCompletedSeason,
  type TeamSeasonRecord,
} from "@/lib/data/league";
import { ManagerPhoto } from "@/components/ManagerPhoto";
import { SeasonStatusPill, FOUNDING_SEASON, type SeasonStatus } from "@/components/SeasonHeader";
import { managerInitials, managerPhotoSrc } from "@/lib/manager-photo";

export const metadata: Metadata = {
  title: "Season History",
  description: "Final standings and results for every season.",
};


function record(t: TeamSeasonRecord): string {
  return `${t.wins}-${t.losses}${t.ties ? `-${t.ties}` : ""}`;
}

function winPct(t: TeamSeasonRecord): number {
  const games = t.wins + t.losses + t.ties;
  return games === 0 ? 0 : (t.wins + t.ties / 2) / games;
}

/** Best regular-season record, points for as the tiebreak. */
function bestRecord(standings: TeamSeasonRecord[]): TeamSeasonRecord | undefined {
  return [...standings].sort((a, b) => winPct(b) - winPct(a) || b.pointsFor - a.pointsFor)[0];
}

function mostPoints(standings: TeamSeasonRecord[]): TeamSeasonRecord | undefined {
  return [...standings].sort((a, b) => b.pointsFor - a.pointsFor)[0];
}

function Stat({ label, primary, value }: { label: string; primary?: string; value?: string }) {
  return (
    <div className="flex flex-col gap-0.5 px-4 py-3">
      <dt className="text-[11px] uppercase tracking-widest text-ivory/50">{label}</dt>
      <dd className="truncate text-sm text-ivory">{primary ?? "—"}</dd>
      {value && <dd className="text-xs tabular-nums text-gold-400">{value}</dd>}
    </div>
  );
}

export default async function HistoryIndex() {
  const [seasons, latestCompleted] = await Promise.all([
    getSeasons(),
    getMostRecentCompletedSeason(),
  ]);
  const seasonDetails = await Promise.all(
    seasons.map(async (season) => {
      const [format, standings] = await Promise.all([getFormat(season), getStandings(season)]);
      const isFinal = latestCompleted !== null && season <= latestCompleted;
      const status: SeasonStatus =
        season === FOUNDING_SEASON ? "founding" : isFinal ? "final" : "in-progress";
      return {
        season,
        format,
        status,
        isFinal,
        champion: isFinal ? standings.find((t) => t.finalRank === 1) : undefined,
        runnerUp: isFinal ? standings.find((t) => t.finalRank === 2) : undefined,
        best: bestRecord(standings),
        points: mostPoints(standings),
      };
    }),
  );

  return (
    <div className="flex flex-col gap-10">
      <header className="flex flex-col gap-2 border-b border-gold-500/20 pb-6">
        <h1 className="font-heading text-4xl tracking-wide text-gold-300">League History</h1>
        <p className="max-w-2xl text-sm text-ivory/75">
          Every season of glory and tears. Pick a season for its final standings, playoff bracket
          and week-by-week recaps.
        </p>
      </header>

      <div className="season-grid grid gap-6 md:grid-cols-2">
        {seasonDetails.map(({ season, format, status, isFinal, champion, runnerUp, best, points }) => {
          const headliner = isFinal ? champion : best;
          return (
            <Link
              key={season}
              href={`/history/${season}`}
              className={`season-card group flex flex-col overflow-hidden rounded-xl border bg-charcoal-700 shadow-lg shadow-black/20 transition duration-200 hover:-translate-y-0.5 hover:border-gold-400 hover:shadow-xl hover:shadow-black/40 ${
                isFinal ? "border-gold-500/40" : "border-emerald-400/30"
              }`}
            >
              <div className="flex items-start justify-between gap-4 bg-gradient-to-br from-burgundy-800/70 via-burgundy-900/40 to-transparent px-6 pt-5 pb-4">
                <div className="flex flex-col gap-2">
                  <span className="font-heading text-5xl leading-none text-gold-300 transition group-hover:text-gold-200">
                    {season}
                  </span>
                  <SeasonStatusPill status={status} />
                </div>
                <span className="mt-1 text-sm text-ivory/50 transition group-hover:text-gold-300">
                  View season →
                </span>
              </div>

              {headliner && (
                <div className="flex items-center gap-4 px-6 py-4">
                  <ManagerPhoto
                    src={managerPhotoSrc(headliner.managerName)}
                    alt={headliner.managerName}
                    initials={managerInitials(headliner.managerName)}
                    size="sm"
                  />
                  <div className="min-w-0">
                    <div className="font-script text-xl leading-tight text-amber">
                      {isFinal ? "Champion" : "Leading the league"}
                    </div>
                    <div className="truncate font-subheading text-lg text-ivory">
                      {headliner.name.trim()}
                    </div>
                    <div className="text-sm text-ivory/60">
                      {headliner.managerName}
                      {!isFinal && <span className="tabular-nums"> · {record(headliner)}</span>}
                    </div>
                  </div>
                </div>
              )}

              <dl className="mt-auto grid grid-cols-3 divide-x divide-gold-500/15 border-t border-gold-500/15 bg-charcoal-800/40">
                {isFinal ? (
                  <Stat label="Runner-up" primary={runnerUp?.managerName} />
                ) : (
                  <Stat
                    label="Format"
                    primary={format ? `${format.teamCount} teams` : undefined}
                    value={format ? `${format.playoffTeamCount} make playoffs` : undefined}
                  />
                )}
                <Stat label="Best record" primary={best?.managerName} value={best ? record(best) : undefined} />
                <Stat
                  label="Most points"
                  primary={points?.managerName}
                  value={points ? points.pointsFor.toFixed(1) : undefined}
                />
              </dl>
            </Link>
          );
        })}
      </div>
    </div>
  );
}
