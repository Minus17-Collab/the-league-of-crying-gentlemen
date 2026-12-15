import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import type { ReactNode } from "react";
import { ManagerPhoto } from "@/components/ManagerPhoto";
import { RecapMatchupCard } from "@/components/recap/RecapMatchupCard";
import { FOUNDING_SEASON } from "@/components/SeasonHeader";
import { getSeasons, getSeasonWeeks, getWeekRecap, type WeekRecap } from "@/lib/data/league";
import { playoffRoundLabel } from "@/lib/home/thisSeason";
import { managerInitials, managerPhotoSrc } from "@/lib/manager-photo";
import { formatContextNumber } from "@/lib/records/format";
import { weekNav } from "@/lib/recap/summary";

export async function generateStaticParams() {
  // Every season in the database except the 2023 inaugural season, which
  // has never had recap pages. Derived from data so a new season's recaps
  // build without a code change (audit F-15).
  const years = (await getSeasons()).filter((year) => year !== 2023);
  const all: { year: string; week: string }[] = [];
  for (const year of years) {
    const weeks = await getSeasonWeeks(year);
    for (const week of weeks) {
      all.push({ year: String(year), week: String(week) });
    }
  }
  return all;
}

export async function generateMetadata({
  params,
}: {
  params: Promise<{ year: string; week: string }>;
}): Promise<Metadata> {
  const { year, week } = await params;
  return {
    title: `Week ${week} recap · ${year}`,
    description: `Weekly recap for the ${year} season, week ${week}.`,
  };
}

const EYEBROW_GLORY = "text-[11px] uppercase tracking-widest text-gold-400";
const EYEBROW_SHAME = "text-[11px] uppercase tracking-widest text-burgundy-200";
const SECTION_HEADING = "font-subheading text-lg tracking-wide text-gold-400";
const PAGER =
  "rounded-md border border-gold-500/30 px-3 py-1.5 text-ivory/80 transition hover:border-gold-400 hover:text-gold-300 max-md:inline-flex max-md:min-h-10 max-md:items-center";
const PAGER_DISABLED = "rounded-md border border-ivory/10 px-3 py-1.5 text-ivory/30";

function awardCardClass(shame: boolean): string {
  return `rounded-xl border bg-gradient-to-br from-burgundy-800/60 via-charcoal-700 to-charcoal-800 p-5 shadow-lg shadow-black/20 ${
    shame ? "border-burgundy-400/30" : "border-gold-500/25"
  }`;
}

function AwardCard({
  shame = false,
  title,
  value,
  sub,
}: {
  shame?: boolean;
  title: string;
  value: string;
  sub: ReactNode;
}) {
  return (
    <div data-testid="recap-award" className={awardCardClass(shame)}>
      <p className={shame ? EYEBROW_SHAME : EYEBROW_GLORY}>
        {shame ? "Hall of shame" : "Hall of glory"} · {title}
      </p>
      <p className="mt-2 font-subheading text-lg text-ivory">{value}</p>
      <p className="mt-1 text-sm text-ivory/60">{sub}</p>
    </div>
  );
}

function Headline({ recap }: { recap: WeekRecap }) {
  if (recap.champion) {
    const { winner, loser } = recap.champion;
    return (
      <section
        aria-label={`${recap.year} champion`}
        className="rounded-xl border-2 border-gold-400/70 bg-gradient-to-br from-gold-500/25 via-burgundy-900/40 to-charcoal-800 p-6 shadow-xl shadow-black/30"
      >
        <div className="flex items-center gap-5">
          <ManagerPhoto
            src={managerPhotoSrc(winner.managerName)}
            alt=""
            initials={managerInitials(winner.managerName)}
            size="sm"
          />
          <div className="min-w-0">
            <div className="font-heading text-xs tracking-[0.3em] text-gold-300">
              {recap.year} CHAMPION
            </div>
            <div className="mt-1 font-heading text-2xl text-gold-200">{winner.teamName}</div>
            <Link
              href={`/managers/${winner.franchiseId}`}
              className="mt-1 inline-block font-script text-2xl capitalize text-amber hover:text-gold-200"
            >
              {winner.managerName}
            </Link>
            <p className="mt-1 text-sm text-ivory/75">
              Beat <span className="capitalize">{loser.managerName}</span>{" "}
              <span className="tabular-nums text-ivory">
                {formatContextNumber(winner.score, 1)}–{formatContextNumber(loser.score, 1)}
              </span>{" "}
              in the final.
            </p>
          </div>
        </div>
      </section>
    );
  }

  if (recap.topScore) {
    const top = recap.topScore;
    return (
      <section
        aria-label="Top score of the week"
        className={awardCardClass(false)}
      >
        <div className="flex items-center gap-5">
          <ManagerPhoto
            src={managerPhotoSrc(top.managerName)}
            alt=""
            initials={managerInitials(top.managerName)}
            size="sm"
          />
          <div className="min-w-0">
            <p className={EYEBROW_GLORY}>Top score of the week</p>
            <p className="mt-1 font-heading text-2xl tabular-nums text-gold-200">
              {formatContextNumber(top.score, 1)}
            </p>
            <p className="mt-1 text-sm text-ivory/75">
              <Link
                href={`/managers/${top.franchiseId}`}
                className="capitalize text-amber hover:text-gold-200"
              >
                {top.managerName}
              </Link>
              {` · ${top.teamName}`}
            </p>
          </div>
        </div>
      </section>
    );
  }

  return null;
}

export default async function WeekRecapPage({
  params,
}: {
  params: Promise<{ year: string; week: string }>;
}) {
  const { year: yearParam, week: weekParam } = await params;
  const year = Number(yearParam);
  const week = Number(weekParam);

  // Same archive rule as generateStaticParams, repeated here so dev-mode
  // rendering matches the static export's 404.
  if (year === FOUNDING_SEASON) notFound();

  const [weeks, recap] = await Promise.all([getSeasonWeeks(year), getWeekRecap(year, week)]);
  if (!weeks.includes(week) || recap.matchups.length === 0) {
    notFound();
  }

  const round = playoffRoundLabel(week, recap.regularWeeks, recap.playoffTeams);
  const { prev, next } = weekNav(weeks, week);

  const blow = recap.biggestBlowout;
  const blowWinner =
    blow == null
      ? null
      : blow.winnerFranchiseId === blow.home.franchiseId
        ? blow.home
        : blow.away;
  const blowLoser = blow == null ? null : blowWinner === blow.home ? blow.away : blow.home;

  return (
    <div className="flex flex-col gap-8">
      <header className="flex flex-col gap-4 border-b border-gold-500/20 pb-6">
        <nav aria-label="Breadcrumb" className="text-xs text-ivory/60">
          <Link
            href="/history"
            className="hover:text-amber max-md:inline-flex max-md:min-h-10 max-md:items-center"
          >
            History
          </Link>
          <span aria-hidden="true" className="mx-2">
            ›
          </span>
          <Link
            href={`/history/${year}`}
            className="hover:text-amber max-md:inline-flex max-md:min-h-10 max-md:items-center"
          >
            {year}
          </Link>
          <span aria-hidden="true" className="mx-2">
            ›
          </span>
          <span aria-current="page" className="text-ivory/80">
            Week {week}
          </span>
        </nav>
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <p className={EYEBROW_GLORY}>
              {year} · {round ?? "Regular season"}
            </p>
            <h1 className="mt-1 font-heading text-3xl tracking-wide text-gold-300 sm:text-4xl">
              Week {week} recap
            </h1>
          </div>
          <nav aria-label="Other weeks" className="flex items-center gap-2 text-sm">
            {prev !== null ? (
              <Link href={`/recap/${year}/${prev}`} className={PAGER}>
                ‹ Week {prev}
              </Link>
            ) : (
              <span className={PAGER_DISABLED}>
                ‹ Prev week
              </span>
            )}
            {next !== null ? (
              <Link href={`/recap/${year}/${next}`} className={PAGER}>
                Week {next} ›
              </Link>
            ) : (
              <span className={PAGER_DISABLED}>
                Next week ›
              </span>
            )}
          </nav>
        </div>
      </header>

      <Headline recap={recap} />

      <section className="flex flex-col gap-3">
        <h2 className={SECTION_HEADING}>Week {week} awards</h2>
        <div className="grid grid-cols-2 gap-4 lg:grid-cols-3">
          {recap.topScore && (
            <AwardCard
              title="Top Score"
              value={`${formatContextNumber(recap.topScore.score, 1)} pts`}
              sub={
                <>
                  <span className="capitalize">{recap.topScore.managerName}</span>
                  {` · ${recap.topScore.teamName}`}
                </>
              }
            />
          )}
          {blow && blowWinner && blowLoser && (
            <AwardCard
              title="Biggest Blowout"
              value={`${formatContextNumber(blow.margin, 1)} pts`}
              sub={
                <>
                  <span className="capitalize">{blowWinner.managerName}</span>
                  {` beat `}
                  <span className="capitalize">{blowLoser.managerName}</span>
                  {` ${formatContextNumber(blowWinner.score, 1)}–${formatContextNumber(blowLoser.score, 1)}`}
                </>
              }
            />
          )}
          {recap.topPlayer && (
            <AwardCard
              title="Top Player"
              value={recap.topPlayer.playerName}
              sub={
                <>
                  {`${recap.topPlayer.position} · ${formatContextNumber(recap.topPlayer.points, 1)} pts · `}
                  <span className="capitalize">{recap.topPlayer.managerName}</span>
                </>
              }
            />
          )}
          {recap.unluckiestLoss && (
            <AwardCard
              shame
              title="Unluckiest Loss"
              value={`${formatContextNumber(recap.unluckiestLoss.side.score, 1)} pts`}
              sub={
                <>
                  <span className="capitalize">{recap.unluckiestLoss.side.managerName}</span>
                  {` lost to `}
                  <span className="capitalize">
                    {recap.unluckiestLoss.opponent.managerName}
                  </span>
                  {` (${formatContextNumber(recap.unluckiestLoss.opponent.score, 1)})`}
                </>
              }
            />
          )}
          {recap.lowestScore && (
            <AwardCard
              shame
              title="Lowest Score"
              value={`${formatContextNumber(recap.lowestScore.score, 1)} pts`}
              sub={
                <>
                  <span className="capitalize">{recap.lowestScore.managerName}</span>
                  {` · ${recap.lowestScore.teamName}`}
                </>
              }
            />
          )}
          {recap.benchBlunder && (
            <AwardCard
              shame
              title="Bench Blunder"
              value={`${formatContextNumber(recap.benchBlunder.benchPoints, 1)} pts on the bench`}
              sub={
                <>
                  <span className="capitalize">{recap.benchBlunder.managerName}</span>
                  {recap.benchBlunder.benchBest
                    ? ` · best: ${recap.benchBlunder.benchBest.playerName} (${formatContextNumber(recap.benchBlunder.benchBest.points, 1)} pts)`
                    : ""}
                </>
              }
            />
          )}
        </div>
      </section>

      <section className="flex flex-col gap-4">
        <h2 className={SECTION_HEADING}>Matchups</h2>
        <div className="grid gap-4 sm:grid-cols-2">
          {recap.matchups.map((m) => (
            <RecapMatchupCard key={`${m.home.teamId}-${m.away.teamId}`} matchup={m} />
          ))}
        </div>
      </section>

      <nav aria-label="More from this season" className="flex flex-wrap gap-x-6 gap-y-2 text-sm">
        <Link
          href={`/history/${year}`}
          className="text-gold-400 hover:text-amber max-md:inline-flex max-md:min-h-10 max-md:items-center"
        >
          Full {year} standings →
        </Link>
        <Link
          href={`/history/${year}#recaps`}
          className="text-gold-400 hover:text-amber max-md:inline-flex max-md:min-h-10 max-md:items-center"
        >
          All {year} recaps →
        </Link>
      </nav>
    </div>
  );
}
