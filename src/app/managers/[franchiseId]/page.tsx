import Link from "next/link";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { ManagerPhoto } from "@/components/ManagerPhoto";
import { Disclosure } from "@/components/Disclosure";
import { SeasonTrendSparkline } from "@/components/SeasonTrendSparkline";
import { ScrollTable } from "@/components/ScrollTable";
import {
  getManagerDetail,
  getManagers,
  getLeagueAveragePointsForBySeason,
  type ManagerDraftPick,
  type ManagerRivalry,
} from "@/lib/data/league";
import { managerInitials, managerPhotoSrc } from "@/lib/manager-photo";
import { AccoladeBadges } from "@/components/AccoladeBadges";
import { CountUp } from "@/components/motion/CountUp";
import { countsFor, getAccolades } from "@/lib/data/accolades";
import { formatRecord, ordinal, rivalryHighlights } from "@/lib/managers/summary";

export async function generateStaticParams() {
  const managers = await getManagers();
  return managers.map((m) => ({ franchiseId: m.franchiseId }));
}

export async function generateMetadata({
  params,
}: {
  params: Promise<{ franchiseId: string }>;
}): Promise<Metadata> {
  const { franchiseId } = await params;
  const manager = await getManagerDetail(franchiseId);
  if (!manager) return {};
  return {
    title: manager.name,
    description: `Career record, best draft picks, and top players for ${manager.name}.`,
  };
}

function fmt(n: number | null, digits = 1): string {
  return n == null ? "—" : n.toFixed(digits);
}

function DraftPickTable({ picks, caption }: { picks: ManagerDraftPick[]; caption: string }) {
  return (
    <ScrollTable label={caption}>
      <table className="w-full border-collapse overflow-hidden rounded-lg border border-gold-500/30 bg-charcoal-700 text-sm text-ivory">
        <caption className="sr-only">{caption}</caption>
        <thead>
          <tr className="border-b border-gold-500/30 bg-charcoal-600 text-left text-ivory/75">
            <th scope="col" className="px-2 py-2 sm:px-4 sm:py-3 font-medium">Player</th>
            <th scope="col" className="px-2 py-2 sm:px-4 sm:py-3 font-medium">Year</th>
            <th scope="col" className="px-2 py-2 sm:px-4 sm:py-3 font-medium">Pick</th>
            <th scope="col" className="px-2 py-2 sm:px-4 sm:py-3 font-medium">Season Points</th>
            <th scope="col" className="px-2 py-2 sm:px-4 sm:py-3 font-medium">VOE</th>
            <th scope="col" className="px-2 py-2 sm:px-4 sm:py-3 font-medium">Regrade</th>
            <th scope="col" className="px-2 py-2 sm:px-4 sm:py-3 font-medium">Draft Night Grade</th>
          </tr>
        </thead>
        <tbody>
          {picks.map((p, i) => (
            <tr key={`${p.playerId}-${p.year}-${i}`} className="border-b border-charcoal-600 last:border-0">
              <th scope="row" className="px-2 py-2 sm:px-4 sm:py-3 text-left font-medium">{p.playerName ?? "Unknown"}</th>
              <td className="px-2 py-2 sm:px-4 sm:py-3 text-ivory/75">{p.year}</td>
              <td className="px-2 py-2 sm:px-4 sm:py-3 whitespace-nowrap text-ivory/75">
                Rd {p.round} (#{p.overallPick})
              </td>
              <td className="px-2 py-2 sm:px-4 sm:py-3">{fmt(p.seasonPoints, 1)}</td>
              <td className="px-2 py-2 sm:px-4 sm:py-3">{p.voe != null ? (p.voe > 0 ? "+" : "") + fmt(p.voe, 1) : "—"}</td>
              <td className="px-2 py-2 sm:px-4 sm:py-3 font-medium text-gold-400">{p.regradeGrade ?? "—"}</td>
              <td className="px-2 py-2 sm:px-4 sm:py-3 text-ivory/75">{p.draftNightGrade ?? "—"}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </ScrollTable>
  );
}

export default async function ManagerDetailPage({
  params,
}: {
  params: Promise<{ franchiseId: string }>;
}) {
  const { franchiseId } = await params;
  const [manager, accolades, managers] = await Promise.all([
    getManagerDetail(franchiseId),
    getAccolades(),
    getManagers(),
  ]);

  if (!manager || manager.seasonsActive.length === 0) {
    notFound();
  }

  const { careerRecord } = manager;
  const accoladeCounts = countsFor(accolades, manager.franchiseId);
  const leagueAverages = await getLeagueAveragePointsForBySeason(
    manager.seasonTrend.map((p) => p.year),
  );
  const overallLeagueAverage =
    leagueAverages.size > 0
      ? [...leagueAverages.values()].reduce((a, b) => a + b, 0) / leagueAverages.size
      : null;

  const nav = [...managers].sort((a, b) => a.name.localeCompare(b.name));
  const navIndex = nav.findIndex((m) => m.franchiseId === franchiseId);
  const prevManager = navIndex >= 0 ? nav[(navIndex - 1 + nav.length) % nav.length] : undefined;
  const nextManager = navIndex >= 0 ? nav[(navIndex + 1) % nav.length] : undefined;

  const firstSeason = manager.seasonsActive[0];
  const lastSeason = manager.seasonsActive[manager.seasonsActive.length - 1];
  const { owns, nemesis } = rivalryHighlights(manager.rivalries);

  return (
    <div className="flex flex-col gap-8">
      {/* Hero */}
      <section className="rounded-2xl border-2 border-gold-400/60 bg-gradient-to-br from-burgundy-800/60 via-charcoal-700 to-charcoal-800 shadow-xl shadow-black/30">
        <div className="flex items-center justify-between gap-2 border-b border-gold-500/20 px-6 py-3">
          <Link href="/managers" className="text-sm text-gold-400 underline underline-offset-2 hover:text-amber max-md:inline-flex max-md:min-h-10 max-md:items-center">
            All managers
          </Link>
          <div className="flex items-center gap-4">
            {prevManager && (
              <Link
                data-testid="manager-prev"
                aria-label={`Previous manager: ${prevManager.name}`}
                href={`/managers/${prevManager.franchiseId}`}
                className="capitalize text-sm text-gold-400 underline underline-offset-2 hover:text-amber max-md:inline-flex max-md:min-h-10 max-md:items-center"
              >
                <span className="max-md:hidden">← {prevManager.name}</span>
                <span className="md:hidden">← Prev</span>
              </Link>
            )}
            {nextManager && (
              <Link
                data-testid="manager-next"
                aria-label={`Next manager: ${nextManager.name}`}
                href={`/managers/${nextManager.franchiseId}`}
                className="capitalize text-sm text-gold-400 underline underline-offset-2 hover:text-amber max-md:inline-flex max-md:min-h-10 max-md:items-center"
              >
                <span className="max-md:hidden">{nextManager.name} →</span>
                <span className="md:hidden">Next →</span>
              </Link>
            )}
          </div>
        </div>
        <div className="flex flex-col items-center gap-4 p-6 text-center md:flex-row md:items-start md:gap-8 md:text-left">
          <ManagerPhoto
            src={managerPhotoSrc(manager.name)}
            alt={manager.name}
            initials={managerInitials(manager.name)}
          />
          <div className="flex min-w-0 flex-1 flex-col gap-3">
            <p className="text-[11px] uppercase tracking-widest text-gold-400">
              {manager.status === "active"
                ? `Active · since ${firstSeason}`
                : firstSeason === lastSeason
                  ? `Retired · ${firstSeason}`
                  : `Retired · ${firstSeason}–${lastSeason}`}
            </p>
            <h1 className="min-w-0 font-heading text-3xl tracking-wide capitalize text-gold-300">{manager.name}</h1>
            <div className="[&_.accolade-badges]:justify-center md:[&_.accolade-badges]:justify-start">
              <AccoladeBadges counts={accoladeCounts} />
            </div>
            <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
              <HeroStat label="Record" value={formatRecord(careerRecord)} />
              <HeroStat label="Titles" value={String(manager.championships)} />
              {/* From the winners bracket (same count as the Playoff Trips accolade).
                  manager.playoffAppearances counts any ESPN playoff seed, and ESPN
                  seeds every team, including those that missed the playoffs. */}
              <HeroStat label="Playoff Trips" value={String(accoladeCounts.playoffs)} />
              <HeroStat
                label="Best Finish"
                value={manager.bestFinish == null ? "—" : ordinal(manager.bestFinish)}
              />
            </div>
            <p className="text-sm text-ivory/60">
              Seasons active: {manager.seasonsActive.join(", ")}
            </p>
          </div>
        </div>
      </section>

      {/* Career summary */}
      <section className="flex flex-col gap-4">
        <h2 className="font-subheading text-lg tracking-wide text-gold-400">Career Summary</h2>
        <div className="flex flex-wrap justify-center gap-4">
          <StatCard label="Avg. Final Rank" value={fmt(manager.averageFinalRank, 1)} />
          <StatCard
            label="Worst Finish"
            value={manager.worstFinish == null ? "—" : ordinal(manager.worstFinish)}
          />
          <StatCard label="Playoff Wins" value={String(manager.playoffWins)} />
          <StatCard label="Players Rostered" value={String(manager.uniquePlayersRostered)} />
          <StatCard label="#1 Overall Picks" value={String(manager.numberOneOverallPicks)} />
          {manager.favoritePlayers.length > 0 && (
            <StatCard
              label={manager.favoritePlayers.length > 1 ? "Favorite Players" : "Favorite Player"}
              value={manager.favoritePlayers.map((p) => p.name).join(" & ")}
              sub={favoriteSub(manager.favoritePlayers)}
            />
          )}
        </div>
        {manager.strongestPosition && (
          <p className="text-sm text-ivory">
            Strongest position group:{" "}
            <span className="font-medium text-gold-400">{manager.strongestPosition.position}</span>{" "}
            ({fmt(manager.strongestPosition.totalPoints, 1)} total points across their career)
          </p>
        )}
      </section>

      {/* Season trend */}
      {manager.seasonTrend.length > 0 && (
        <section data-testid="season-trend" className="flex flex-col gap-3">
          <h2 className="font-subheading text-lg tracking-wide text-gold-400">Season Trend</h2>
          <SeasonTrendSparkline points={manager.seasonTrend} leagueAverage={overallLeagueAverage} />
        </section>
      )}

      {/* Top scorers */}
      <section className="flex flex-col gap-3">
        <h2 className="font-subheading text-lg tracking-wide text-gold-400">Top Scorers Ever Rostered</h2>
        {manager.topScorers.length === 0 ? (
          <p className="text-sm text-ivory">No lineup data available yet.</p>
        ) : (
          <ScrollTable label="Top scorers ever rostered">
            <table className="w-full border-collapse overflow-hidden rounded-lg border border-gold-500/30 bg-charcoal-700 text-sm text-ivory">
              <caption className="sr-only">Top scorers ever rostered</caption>
              <thead>
                <tr className="border-b border-gold-500/30 bg-charcoal-600 text-left text-ivory/75">
                  <th scope="col" className="px-2 py-2 sm:px-4 sm:py-3 font-medium">Player</th>
                  <th scope="col" className="px-2 py-2 sm:px-4 sm:py-3 font-medium">Position</th>
                  <th scope="col" className="px-2 py-2 sm:px-4 sm:py-3 font-medium">Seasons</th>
                  <th scope="col" className="px-2 py-2 sm:px-4 sm:py-3 font-medium">Total Points</th>
                </tr>
              </thead>
              <tbody>
                {manager.topScorers.map((p) => (
                  <tr key={p.playerId} className="border-b border-charcoal-600 last:border-0">
                    <th scope="row" className="px-2 py-2 sm:px-4 sm:py-3 text-left font-medium">{p.name}</th>
                    <td className="px-2 py-2 sm:px-4 sm:py-3 text-ivory/75">{p.position}</td>
                    <td className="px-2 py-2 sm:px-4 sm:py-3 text-ivory/75">{p.seasons.join(", ")}</td>
                    <td className="px-2 py-2 sm:px-4 sm:py-3">{fmt(p.totalPoints, 1)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </ScrollTable>
        )}
      </section>

      {/* Best draft picks */}
      <section className="flex flex-col gap-3">
        <div className="flex flex-col gap-1">
          <p className="text-[11px] uppercase tracking-widest text-gold-400">Hall of glory</p>
          <h2 className="font-subheading text-lg tracking-wide text-gold-400">Draft day steals</h2>
        </div>
        <Disclosure summary="How Regrade and Draft Night Grade are calculated">
          <p>
            Regrade (VOE) compares each pick&apos;s actual season points to the expected value for
            that positional draft slot (QB1, RB2, …), pooled across this league&apos;s own draft
            history and scaled to each season&apos;s scoring level — VOE is in season points;
            the letter grade is curved within the same position and season. Draft Night Grade is curved against
            market ADP (Fantasy Football Calculator)
            and is approximate — see{" "}
            <code className="rounded bg-charcoal-900 px-1 py-0.5 text-gold-300">data_gaps</code>{" "}
            for details.
          </p>
        </Disclosure>
        {manager.bestDraftPicks.length === 0 ? (
          <p className="text-sm text-ivory">No graded draft picks available yet.</p>
        ) : (
          <DraftPickTable picks={manager.bestDraftPicks} caption="Best draft picks" />
        )}
      </section>

      {/* Worst draft picks */}
      <section className="flex flex-col gap-3">
        <div className="flex flex-col gap-1">
          <p className="text-[11px] uppercase tracking-widest text-gold-400">Hall of shame</p>
          <h2 className="font-subheading text-lg tracking-wide text-gold-400">Draft day regrets</h2>
        </div>
        {manager.worstDraftPicks.length === 0 ? (
          <p className="text-sm text-ivory">No graded draft picks available yet.</p>
        ) : (
          <DraftPickTable picks={manager.worstDraftPicks} caption="Worst draft picks" />
        )}
      </section>

      {/* Rivalries */}
      <section className="flex flex-col gap-3">
        <h2 className="font-subheading text-lg tracking-wide text-gold-400">Rivalries</h2>
        <p className="max-w-2xl text-xs text-ivory/60">
          Regular season only, excluding the 2023 founding season — same scope as{" "}
          <Link href="/h2h" className="underline underline-offset-2 hover:text-amber">
            the head-to-head page
          </Link>
          .
        </p>
        {(owns !== null || nemesis !== null) && (
          <div className="flex flex-wrap justify-center gap-4">
            {owns !== null && <RivalryCard label="Owns" r={owns} />}
            {nemesis !== null && <RivalryCard label="Nemesis" r={nemesis} />}
          </div>
        )}
        {manager.rivalries.length === 0 ? (
          <p className="text-sm text-ivory">No regular-season matchups recorded yet.</p>
        ) : (
          <ScrollTable label="Rivalries by games played">
            <table className="w-full border-collapse overflow-hidden rounded-lg border border-gold-500/30 bg-charcoal-700 text-sm text-ivory">
              <caption className="sr-only">Rivalries by games played</caption>
              <thead>
                <tr className="border-b border-gold-500/30 bg-charcoal-600 text-left text-ivory/75">
                  <th scope="col" className="px-2 py-2 sm:px-4 sm:py-3 font-medium">Opponent</th>
                  <th scope="col" className="px-2 py-2 sm:px-4 sm:py-3 font-medium">Record</th>
                  <th scope="col" className="px-2 py-2 sm:px-4 sm:py-3 font-medium">Points For</th>
                  <th scope="col" className="px-2 py-2 sm:px-4 sm:py-3 font-medium">Points Against</th>
                </tr>
              </thead>
              <tbody>
                {manager.rivalries.map((r) => (
                  <tr key={r.opponentFranchiseId} className="border-b border-charcoal-600 last:border-0">
                    <th scope="row" className="px-2 py-2 sm:px-4 sm:py-3 text-left font-medium">
                      <Link
                        href={`/managers/${r.opponentFranchiseId}`}
                        className="underline underline-offset-2 hover:text-amber"
                      >
                        {r.opponentName}
                      </Link>
                    </th>
                    <td className="px-2 py-2 sm:px-4 sm:py-3 text-ivory/75">
                      {r.wins}-{r.losses}
                      {r.ties ? `-${r.ties}` : ""}
                    </td>
                    <td className="px-2 py-2 sm:px-4 sm:py-3">{fmt(r.pointsFor, 1)}</td>
                    <td className="px-2 py-2 sm:px-4 sm:py-3">{fmt(r.pointsAgainst, 1)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </ScrollTable>
        )}
      </section>
    </div>
  );
}

function favoriteSub(
  favorites: { position: string; starts: number; seasons: number[] }[],
): string {
  const [first] = favorites;
  if (!first) return "";
  if (favorites.length > 1) {
    const positions = [...new Set(favorites.map((f) => f.position))].join("/");
    return `${positions} · ${first.starts} starts each`;
  }
  return `${first.position} · ${first.starts} starts${
    first.seasons.length > 1 ? ` across ${first.seasons.join(" & ")}` : ""
  }`;
}

function HeroStat({ label, value }: { label: string; value: string }) {
  return (
    <div data-testid="hero-stat">
      <div className="text-[11px] uppercase tracking-widest text-gold-400">{label}</div>
      <div className="text-2xl font-semibold tabular-nums text-ivory">
        <CountUp value={value} />
      </div>
    </div>
  );
}

function RivalryCard({ label, r }: { label: string; r: ManagerRivalry }) {
  return (
    <Link
      href="/h2h"
      data-testid="rivalry-highlight"
      className="group w-full sm:w-[calc(50%-0.5rem)] rounded-xl border border-gold-500/25 bg-gradient-to-br from-burgundy-800/60 via-charcoal-700 to-charcoal-800 p-4 shadow-lg shadow-black/20 transition hover:-translate-y-0.5 hover:border-gold-400 hover:shadow-black/30"
    >
      <div className="text-[11px] uppercase tracking-widest text-gold-400">{label}</div>
      <div className="font-subheading text-lg capitalize text-ivory">{r.opponentName}</div>
      <div className="text-sm tabular-nums text-ivory/60">
        {formatRecord(r)} · {r.games} meetings
      </div>
      <div className="text-xs text-ivory/40 group-hover:text-gold-300">See the H2H page →</div>
    </Link>
  );
}

function StatCard({ label, value, sub }: { label: string; value: string; sub?: string }) {
  return (
    <div
      data-testid="stat-card"
      className="min-w-0 w-[calc(50%-0.5rem)] sm:w-[calc(33.333%-0.667rem)] rounded-xl border border-gold-500/25 bg-gradient-to-br from-burgundy-800/60 via-charcoal-700 to-charcoal-800 p-4 shadow-lg shadow-black/20"
    >
      <div className="text-[11px] uppercase tracking-widest text-gold-400">{label}</div>
      <div className="break-words text-xl font-semibold tabular-nums text-ivory">
        <CountUp value={value} />
      </div>
      {sub && <div className="text-xs text-ivory/60">{sub}</div>}
    </div>
  );
}
