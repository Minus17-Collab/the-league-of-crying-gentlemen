import Link from "next/link";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import {
  getSeasons,
  getStandings,
  getFormat,
  getPlayoffBracket,
  getMostRecentCompletedSeason,
  getSeasonWeeks,
  type PlayoffMatchup,
  type TeamSeasonRecord,
} from "@/lib/data/league";
import { SortableStandings } from "@/components/SortableStandings";
import { ManagerPhoto } from "@/components/ManagerPhoto";
import { SeasonHeader, formatChips, FOUNDING_SEASON, type SeasonStatus } from "@/components/SeasonHeader";
import { managerInitials, managerPhotoSrc } from "@/lib/manager-photo";
import { Reveal } from "@/components/motion/Reveal";
import { layoutBracket } from "@/lib/bracket/layout";

export async function generateStaticParams() {
  const seasons = await getSeasons();
  return seasons.map((year) => ({ year: String(year) }));
}

export async function generateMetadata({
  params,
}: {
  params: Promise<{ year: string }>;
}): Promise<Metadata> {
  const { year } = await params;
  return {
    title: `${year} Season`,
    description: `Full ${year} standings, results, and playoff bracket.`,
  };
}

// The winners bracket is a clean single-elimination tree (no consolation
// games mixed in), so its rounds can be named by how far they are from the
// final. The round count comes from the bracket size, not from the rounds
// stored so far, so a bracket that has only played its first round still
// labels it correctly mid-playoffs.
function winnersRoundLabel(round: PlayoffMatchup[], roundIndex: number, totalRounds: number): string {
  if (round.some((m) => m.isChampionship)) return "Championship";
  const fromFinal = totalRounds - 1 - roundIndex;
  if (fromFinal === 0) return "Championship";
  if (fromFinal === 1) return "Semifinals";
  if (fromFinal === 2) return "Quarterfinals";
  return `Round ${roundIndex + 1}`;
}

function groupByWeek(matchups: PlayoffMatchup[]): PlayoffMatchup[][] {
  return Object.values(
    matchups.reduce<Record<number, PlayoffMatchup[]>>((acc, m) => {
      (acc[m.week] ??= []).push(m);
      return acc;
    }, {}),
  ).sort((a, b) => a[0].week - b[0].week);
}

function MatchupCard({ matchup }: { matchup: PlayoffMatchup }) {
  const highScore = Math.max(matchup.home?.score ?? -Infinity, matchup.away?.score ?? -Infinity);
  return (
    <div
      data-tap-exempt
      className={`matchup-card flex flex-col divide-y divide-gold-500/10 overflow-hidden rounded-lg border text-sm ${
        matchup.isChampionship
          ? "border-2 border-gold-400 bg-gradient-to-br from-gold-500/20 to-charcoal-700 shadow-lg shadow-gold-500/10"
          : "border-gold-500/25 bg-charcoal-700"
      }`}
    >
      {matchup.isChampionship && (
        <div className="bg-gold-500/15 px-3 py-1.5 text-center text-[11px] font-semibold uppercase tracking-[0.2em] text-gold-300">
          <span aria-hidden="true">🏆</span> Championship
        </div>
      )}
      {[matchup.home, matchup.away].map((team, k) => {
        const won = matchup.isFinal && team?.score != null && team.score === highScore;
        return team ? (
          <div
            key={k}
            className={`flex items-center justify-between gap-3 px-3 py-2 ${
              won ? "bg-gold-500/10 font-semibold text-ivory" : "text-ivory/60"
            }`}
          >
            <span className="flex min-w-0 items-center gap-2">
              {team.seed != null && (
                <span className="w-6 shrink-0 text-xs tabular-nums text-ivory/40">#{team.seed}</span>
              )}
              <Link
                href={`/managers/${team.franchiseId}`}
                className="truncate hover:text-amber hover:underline"
              >
                {team.managerName}
              </Link>
              {won && matchup.isChampionship && <span role="img" aria-label="Champion">👑</span>}
            </span>
            <span className={`tabular-nums ${won ? "text-gold-300" : ""}`}>
              {team.score != null ? team.score.toFixed(1) : "—"}
            </span>
          </div>
        ) : (
          <div key={k} className="px-3 py-2 italic text-ivory/40">
            Bye
          </div>
        );
      })}
    </div>
  );
}

function SectionHeading({ id, title, blurb }: { id: string; title: string; blurb?: string }) {
  return (
    <div id={id} className="flex flex-col gap-1">
      <h2 className="font-subheading text-2xl text-gold-400">{title}</h2>
      {blurb && <p className="text-sm text-ivory/60">{blurb}</p>}
    </div>
  );
}

function Podium({ standings }: { standings: TeamSeasonRecord[] }) {
  const places = [
    { rank: 2, label: "Runner-up", icon: "🥈" },
    { rank: 3, label: "Third place", icon: "🥉" },
  ];
  return (
    <ul className="flex flex-col gap-2">
      {places.map(({ rank, label, icon }) => {
        const t = standings.find((s) => s.finalRank === rank);
        if (!t) return null;
        return (
          <li key={rank} className="flex items-center gap-3 rounded-lg border border-gold-500/15 bg-charcoal-800/50 px-4 py-2.5">
            <span className="text-lg" aria-hidden="true">
              {icon}
            </span>
            <div className="min-w-0">
              <div className="text-[11px] uppercase tracking-widest text-ivory/50">{label}</div>
              <div className="truncate text-sm text-ivory">
                {t.name.trim()} <span className="text-ivory/50">· {t.managerName}</span>
              </div>
            </div>
          </li>
        );
      })}
    </ul>
  );
}

export default async function SeasonHistory({
  params,
}: {
  params: Promise<{ year: string }>;
}) {
  const { year: yearParam } = await params;
  const year = Number(yearParam);
  const [standings, format, bracket] = await Promise.all([
    getStandings(year),
    getFormat(year),
    getPlayoffBracket(year),
  ]);

  if (standings.length === 0) {
    notFound();
  }

  const [seasons, latestCompleted, weeks] = await Promise.all([
    getSeasons(),
    getMostRecentCompletedSeason(),
    getSeasonWeeks(year),
  ]);
  const isFinal = latestCompleted !== null && year <= latestCompleted;
  const status: SeasonStatus = year === FOUNDING_SEASON ? "founding" : isFinal ? "final" : "in-progress";

  const winnersRounds = groupByWeek(bracket.winners);
  const consolationRounds = groupByWeek(bracket.consolation);
  const winnersConsolationRounds = groupByWeek(bracket.winnersConsolation);
  const totalWinnersRounds = Math.max(
    winnersRounds.length,
    format ? Math.ceil(Math.log2(Math.max(format.playoffTeamCount, 2))) : 0,
  );
  const { rounds: bracketRounds, links: bracketLinks } = layoutBracket(winnersRounds);

  const champion = isFinal ? standings.find((t) => t.finalRank === 1) : undefined;
  const title = bracket.winners.find((m) => m.isChampionship && m.isFinal);
  const titleLoser =
    champion && title
      ? [title.home, title.away].find((t) => t && t.franchiseId !== champion.franchiseId)
      : undefined;
  const titleWinner =
    champion && title
      ? [title.home, title.away].find((t) => t && t.franchiseId === champion.franchiseId)
      : undefined;

  const regularWeeks = format ? weeks.filter((w) => w <= format.matchupPeriodCount) : weeks;
  const playoffWeeks = format ? weeks.filter((w) => w > format.matchupPeriodCount) : [];

  const jumpLinks = [
    { href: "#standings", label: "Standings" },
    ...(winnersRounds.length > 0 ? [{ href: "#playoffs", label: "Playoffs" }] : []),
    ...(winnersConsolationRounds.length > 0 ? [{ href: "#placement", label: "Placement games" }] : []),
    ...(consolationRounds.length > 0 ? [{ href: "#consolation", label: "Consolation" }] : []),
    ...(weeks.length > 0 && year !== FOUNDING_SEASON ? [{ href: "#recaps", label: "Weekly recaps" }] : []),
  ];

  return (
    <div className="flex flex-col gap-10">
      <SeasonHeader year={year} seasons={seasons} status={status} chips={formatChips(format)} />

      {champion && (
        <Reveal>
          <section
            aria-label={`${year} champion`}
            className="champion-hero foil grid gap-6 rounded-xl border-2 border-gold-400/70 bg-gradient-to-br from-gold-500/25 via-burgundy-900/40 to-charcoal-800 p-6 shadow-xl shadow-black/30 md:grid-cols-[1fr_minmax(0,20rem)] md:items-center"
          >
            <div className="flex items-center gap-5">
              <ManagerPhoto
                src={managerPhotoSrc(champion.managerName)}
                alt={champion.managerName}
                initials={managerInitials(champion.managerName)}
              />
              <div className="min-w-0" data-tap-exempt>
                <div className="font-heading text-xs tracking-[0.3em] text-gold-300">{year} CHAMPION</div>
                <div className="mt-1 font-heading text-3xl text-gold-200">{champion.name.trim()}</div>
                <Link
                  href={`/managers/${champion.franchiseId}`}
                  className="mt-1 inline-block font-script text-2xl text-amber hover:text-gold-200"
                >
                  {champion.managerName}
                </Link>
                {titleWinner?.score != null && titleLoser?.score != null && (
                  <p className="mt-2 text-sm text-ivory/75">
                    Beat {titleLoser.managerName}{" "}
                    <span className="tabular-nums text-ivory">
                      {titleWinner.score.toFixed(1)}–{titleLoser.score.toFixed(1)}
                    </span>{" "}
                    in the final.
                  </p>
                )}
              </div>
            </div>
            <Podium standings={standings} />
          </section>
        </Reveal>
      )}

      <nav aria-label="On this page" className="jump-links -mt-4 flex flex-wrap gap-2">
        {jumpLinks.map((l) => (
          <a
            key={l.href}
            href={l.href}
            className="rounded-full border border-gold-500/30 px-4 py-1.5 text-sm text-ivory/80 transition hover:border-gold-400 hover:bg-gold-500/10 hover:text-gold-300 max-md:inline-flex max-md:min-h-10 max-md:items-center"
          >
            {l.label}
          </a>
        ))}
      </nav>

      <section className="flex flex-col gap-4">
        <SectionHeading
          id="standings"
          title={isFinal ? "Final standings" : "Standings so far"}
          blurb={
            isFinal
              ? "Click a column to sort. Gold points mark the season's top scorer."
              : "Ordered by record, then points for. Not official seeding until the season ends."
          }
        />
        <SortableStandings
          standings={standings}
          isFinal={isFinal}
          playoffTeamIds={bracket.winners
            .flatMap((m) => [m.home?.teamId, m.away?.teamId])
            .filter((id): id is string => !!id)}
        />
      </section>

      {winnersRounds.length > 0 && (
        <section className="flex flex-col gap-4">
          <SectionHeading id="playoffs" title="Playoff bracket" blurb={format ? `Top ${format.playoffTeamCount} teams, single elimination.` : "Single elimination."} />
          <Reveal className="bracket grid gap-4 sm:grid-cols-2 lg:grid-cols-3 lg:gap-x-12">
            {bracketRounds.map((round, i) => (
              <div key={round[0].week} data-testid="bracket-round" className="flex flex-col gap-3">
                <h3 className="flex items-baseline justify-between border-b border-gold-500/20 pb-1 text-sm font-medium text-gold-300">
                  {winnersRoundLabel(round, i, totalWinnersRounds)}
                  <span className="text-xs font-normal text-ivory/40">Week {round[0].week}</span>
                </h3>
                <div className="flex flex-1 flex-col justify-around gap-3 lg:justify-normal lg:gap-0">
                  {round.map((matchup, j) => (
                    <div
                      key={j}
                      className="bracket-slot relative lg:flex lg:flex-1 lg:flex-col lg:justify-center lg:py-1.5"
                    >
                      {i < bracketLinks.length && bracketLinks[i] === "pair" && (
                        <>
                          <span
                            aria-hidden="true"
                            className="bracket-line bracket-line-x absolute left-full top-[calc(50%-1px)] hidden h-0.5 w-6 origin-left bg-gold-500/40 lg:block"
                            style={{ "--draw-delay": `${i * 700}ms` } as React.CSSProperties}
                          />
                          <span
                            aria-hidden="true"
                            className={`bracket-line bracket-line-y absolute left-[calc(100%+1.5rem-1px)] hidden w-0.5 bg-gold-500/40 lg:block ${
                              j % 2 === 0
                                ? "top-1/2 h-1/2 origin-top"
                                : "bottom-1/2 h-1/2 origin-bottom"
                            }`}
                            style={{ "--draw-delay": `${i * 700 + 250}ms` } as React.CSSProperties}
                          />
                        </>
                      )}
                      {i < bracketLinks.length && bracketLinks[i] === "straight" && (
                        <span
                          aria-hidden="true"
                          className="bracket-line bracket-line-x absolute left-full top-[calc(50%-1px)] hidden h-0.5 w-12 origin-left bg-gold-500/40 lg:block"
                          style={{ "--draw-delay": `${i * 700}ms` } as React.CSSProperties}
                        />
                      )}
                      {i > 0 && bracketLinks[i - 1] === "pair" && (
                        <span
                          aria-hidden="true"
                          className="bracket-line bracket-line-x absolute right-full top-[calc(50%-1px)] hidden h-0.5 w-6 origin-left bg-gold-500/40 lg:block"
                          style={{ "--draw-delay": `${(i - 1) * 700 + 450}ms` } as React.CSSProperties}
                        />
                      )}
                      <MatchupCard matchup={matchup} />
                    </div>
                  ))}
                </div>
              </div>
            ))}
          </Reveal>
        </section>
      )}

      {winnersConsolationRounds.length > 0 && (
        <section className="flex flex-col gap-4">
          <SectionHeading
            id="placement"
            title="Placement games"
            blurb="Playoff teams knocked out early, playing for final placement."
          />
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {winnersConsolationRounds.map((round) => (
              <div key={round[0].week} className="flex flex-col gap-3">
                <h3 className="border-b border-gold-500/20 pb-1 text-xs text-ivory/40">Week {round[0].week}</h3>
                {round.map((matchup, j) => (
                  <MatchupCard key={j} matchup={matchup} />
                ))}
              </div>
            ))}
          </div>
        </section>
      )}

      {consolationRounds.length > 0 && (
        <section className="flex flex-col gap-4">
          <SectionHeading
            id="consolation"
            title="Consolation bracket"
            blurb="Teams that missed the playoffs, playing for pride (and to stay out of last)."
          />
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {consolationRounds.map((round) => (
              <div key={round[0].week} className="flex flex-col gap-3">
                <h3 className="border-b border-gold-500/20 pb-1 text-xs text-ivory/40">Week {round[0].week}</h3>
                {round.map((matchup, j) => (
                  <MatchupCard key={j} matchup={matchup} />
                ))}
              </div>
            ))}
          </div>
        </section>
      )}

      {weeks.length > 0 && year !== FOUNDING_SEASON && (
        <section className="flex flex-col gap-4">
          <SectionHeading id="recaps" title="Weekly recaps" blurb="Every matchup, score and blowout, week by week." />
          <ul className="flex flex-wrap gap-2">
            {regularWeeks.map((w) => (
              <li key={w}>
                <Link
                  href={`/recap/${year}/${w}`}
                  className="flex h-10 min-w-14 items-center justify-center rounded-md border border-gold-500/25 bg-charcoal-700 px-3 text-sm tabular-nums text-ivory/80 transition hover:border-gold-400 hover:bg-gold-500/10 hover:text-gold-300"
                >
                  Wk {w}
                </Link>
              </li>
            ))}
            {playoffWeeks.map((w) => (
              <li key={w}>
                <Link
                  href={`/recap/${year}/${w}`}
                  className="flex h-10 min-w-14 items-center justify-center rounded-md border border-gold-500/50 bg-burgundy-800/60 px-3 text-sm tabular-nums text-gold-300 transition hover:border-gold-300 hover:bg-burgundy-700"
                >
                  Wk {w} · Playoffs
                </Link>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
