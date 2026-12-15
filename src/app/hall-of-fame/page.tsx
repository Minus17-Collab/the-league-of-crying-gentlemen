import Link from "next/link";
import type { Metadata } from "next";
import {
  getAllTimeLeaderboards,
  getAllTimeRecords,
  getIncludedSeasonYears,
  type AllTimeRecordEntry,
  type LeaderboardRowDisplay,
} from "@/lib/data/records";
import { formatRecordValue } from "@/lib/records/format";
import { RecordCard as RecordCardBase } from "@/components/RecordCard";
import { Disclosure } from "@/components/Disclosure";
import { ManagerPhoto } from "@/components/ManagerPhoto";
import { getAwards, getChampions } from "@/lib/data/league";
import { getComputedRecords, getDrafterRecords, getSingleGameRecords, type ComputedRecordEntry } from "@/lib/data/records";
import { getAccolades } from "@/lib/data/accolades";
import { managerInitials, managerPhotoSrc } from "@/lib/manager-photo";
import { Reveal } from "@/components/motion/Reveal";

export const metadata: Metadata = {
  title: "Hall of Fame",
  description: "Champions, all-time records, single-game records and accolades.",
};

/** Records nobody wants to hold: shown with a crying face, not a trophy. */
const SHAME_KEYS = new Set([
  "alltime_lowest_scoring_season",
  "alltime_lowest_single_week_regular",
  "alltime_lowest_single_week_playoff",
  "alltime_worst_avg_margin_of_defeat",
  "alltime_longest_losing_streak",
  "alltime_unluckiest_season",
  "alltime_most_regular_season_losses",
]);

/** Shorter descriptions where the stored one is long or shows internal
 * wording ("labeled crossSeason in context"). */
const SHORT_DESCRIPTIONS: Record<string, string> = {
  alltime_highest_single_week_regular: "Most points in one regular-season week. Includes this season's finished weeks.",
  alltime_lowest_single_week_regular: "Fewest points in one regular-season week. Includes this season's finished weeks.",
  alltime_highest_single_week_playoff: "Most points in one winners-bracket playoff week.",
  alltime_lowest_single_week_playoff: "Fewest points in one winners-bracket playoff week.",
  alltime_longest_win_streak:
    "Longest regular-season win streak. Can carry over from one season into the next. The top 5 shows each manager's best streak.",
  alltime_longest_losing_streak:
    "Longest regular-season losing streak. Can carry over from one season into the next. The top 5 shows each manager's worst streak.",
};

function joinYears(years: number[]): string {
  if (years.length < 3) return years.join(" and ");
  return `${years.slice(0, -1).join(", ")} and ${years[years.length - 1]}`;
}

function SectionHeading({ id, title, blurb }: { id: string; title: string; blurb?: string }) {
  return (
    <div id={id} className="flex flex-col gap-1">
      <h2 className="font-subheading text-2xl text-gold-400">{title}</h2>
      {blurb && <p className="max-w-2xl text-sm text-ivory/60">{blurb}</p>}
    </div>
  );
}

function Grid({
  entries,
  boards,
  computed = [],
}: {
  entries: AllTimeRecordEntry[];
  boards: Map<string, LeaderboardRowDisplay[]>;
  /** Build-time records (no stored row) shown after the stored ones. */
  computed?: ComputedRecordEntry[];
}) {
  return (
    <div className="grid grid-cols-1 items-start gap-5 md:grid-cols-2">
      {entries.map((e) => (
        <RecordCard key={e.definition.key} entry={e} leaderboard={boards.get(e.definition.key)} />
      ))}
      {computed.map((c) => (
        <RecordCardBase
          key={c.definition.key}
          title={c.definition.title}
          scope={c.definition.section === "playoffs" ? "Playoffs" : undefined}
          // No qualifying holder yet: a dash, not a fake "0.00" or "F".
          value={c.holders.length === 0 ? "—" : formatRecordValue(c.definition.key, c.value)}
          description={c.definition.description}
          holders={c.holders}
          recordKey={c.definition.key}
          leaderboard={c.leaderboard}
          shame={c.definition.shame}
        />
      ))}
    </div>
  );
}

function RecordCard({
  entry,
  leaderboard,
}: {
  entry: AllTimeRecordEntry;
  leaderboard?: LeaderboardRowDisplay[];
}) {
  return (
    <RecordCardBase
      title={entry.definition.title}
      scope={entry.isPlayoff ? "Playoffs" : undefined}
      // The stored value is rounded to two decimals; when a top 5 exists,
      // show its full-precision #1 so the headline and the list agree.
      value={formatRecordValue(entry.definition.key, leaderboard?.[0]?.value ?? entry.value)}
      description={SHORT_DESCRIPTIONS[entry.definition.key] ?? entry.definition.description}
      holders={entry.holders}
      recordKey={entry.definition.key}
      leaderboard={leaderboard}
      shame={SHAME_KEYS.has(entry.definition.key)}
    />
  );
}

export default async function HallOfFame() {
  const [allTime, years, champions, awards, singleGame, accolades, computed, drafterRecords] = await Promise.all([
    getAllTimeRecords(),
    getIncludedSeasonYears(),
    getChampions(),
    getAwards(),
    getSingleGameRecords(),
    getAccolades(),
    getComputedRecords(),
    getDrafterRecords(),
  ]);
  const boards = await getAllTimeLeaderboards(allTime);

  const regularSeasonScoring = allTime.filter((e) =>
    ["alltime_highest_scoring_season", "alltime_lowest_scoring_season"].includes(e.definition.key),
  );
  const singleWeekRegular = allTime.filter(
    (e) => e.definition.key.includes("single_week") && !e.isPlayoff,
  );
  const singleWeekPlayoff = allTime.filter(
    (e) => e.definition.key.includes("single_week") && e.isPlayoff,
  );
  const margins = allTime.filter((e) => e.definition.key.includes("margin"));
  const streaks = allTime.filter((e) => e.definition.key.includes("streak"));
  const luck = allTime.filter((e) => e.definition.key.includes("luck"));
  const otherRegular = allTime.filter((e) =>
    ["alltime_toughest_schedule", "alltime_easiest_schedule"].includes(e.definition.key),
  );
  const careerRecords = allTime.filter((e) =>
    [
      "alltime_most_regular_season_wins",
      "alltime_most_regular_season_losses",
      "alltime_best_win_percentage",
    ].includes(e.definition.key),
  );
  const otherPlayoff = allTime.filter((e) => e.definition.key === "alltime_highest_scoring_playoff_run");

  const jump = [
    { href: "#champions", label: "Champions" },
    { href: "#scoring", label: "Scoring" },
    { href: "#single-game", label: "Single game" },
    { href: "#margins", label: "Margins" },
    { href: "#streaks", label: "Streaks" },
    { href: "#luck", label: "Luck" },
    { href: "#schedule", label: "Schedule" },
    { href: "#career", label: "Career" },
    { href: "#playoffs", label: "Playoffs" },
    { href: "#accolades", label: "Accolades" },
    ...(awards.length > 0 ? [{ href: "#awards", label: "Awards" }] : []),
  ];

  return (
    <div className="flex flex-col gap-12">
      <header className="flex flex-col gap-4 border-b border-gold-500/20 pb-6">
        <h1 className="font-heading text-4xl tracking-wide text-gold-300">Hall of Fame</h1>
        <p className="max-w-2xl text-sm text-ivory/75">
          Champions, records and accolades: the best, the worst and the most painful moments in
          league history. Click any record to see its top 5. 🏆 marks the glory, 😢 marks the shame.
        </p>
        <Disclosure summary="What counts">
          <p>
            Season, streak and luck records cover the {joinYears(years.slice().reverse())} regular seasons; a
            season counts once its regular season is over, and its playoff records once the season is final.
            Single-week high and low scores also count finished weeks of the season in
            progress. The 2023 founding season used different scoring rules, so it is left out of
            every record. Playoff records count winners-bracket games only. Ties are never broken:
            every co-holder is listed. Champions and accolades count every season, 2023 included.
          </p>
        </Disclosure>
        <div className="flex flex-wrap items-center gap-2">
          <nav aria-label="Record categories" className="flex flex-wrap gap-2">
            {jump.map((j) => (
              <a
                key={j.href}
                href={j.href}
                className="rounded-full border border-gold-500/30 px-4 py-1.5 text-sm text-ivory/80 transition hover:border-gold-400 hover:bg-gold-500/10 hover:text-gold-300 max-md:inline-flex max-md:min-h-10 max-md:items-center"
              >
                {j.label}
              </a>
            ))}
          </nav>
          <span className="mx-2 hidden h-5 w-px bg-gold-500/20 sm:block" aria-hidden="true" />
          {years.map((year) => (
            <Link
              key={year}
              href={`/records/${year}`}
              className="rounded-full border border-gold-500/50 bg-burgundy-800/60 px-4 py-1.5 text-sm text-gold-300 transition hover:border-gold-300 hover:bg-burgundy-700 max-md:inline-flex max-md:min-h-10 max-md:items-center"
            >
              {year} records →
            </Link>
          ))}
        </div>
      </header>

      <section className="flex flex-col gap-5">
        <SectionHeading id="champions" title="Champions" />
        {champions.length === 0 ? (
          <p className="text-sm text-ivory/75">No champions recorded yet.</p>
        ) : (
          <Reveal className="grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
            {champions.map((c, i) => (
              <Link
                key={c.year}
                href={`/managers/${c.franchiseId}`}
                className="champion-card foil group flex items-center gap-4 rounded-xl border-2 border-gold-400/60 bg-gradient-to-br from-gold-500/20 via-burgundy-900/40 to-charcoal-800 p-5 shadow-lg shadow-black/30 transition hover:-translate-y-0.5 hover:border-gold-300"
                style={{ "--foil-delay": `${i * 150}ms` } as React.CSSProperties}
              >
                <ManagerPhoto
                  src={managerPhotoSrc(c.managerName)}
                  alt={c.managerName}
                  initials={managerInitials(c.managerName)}
                  size="sm"
                />
                <div className="min-w-0">
                  <div className="font-heading text-xs tracking-[0.3em] text-gold-300">{c.year} CHAMPION</div>
                  <div className="truncate font-subheading text-lg text-ivory">{c.teamName.trim()}</div>
                  <div className="font-script text-xl text-amber">{c.managerName}</div>
                </div>
              </Link>
            ))}
          </Reveal>
        )}
      </section>

      <section className="flex flex-col gap-5">
        <SectionHeading id="scoring" title="Scoring" blurb="Season totals and single weeks, regular season." />
        <Grid entries={[...regularSeasonScoring, ...singleWeekRegular]} boards={boards} />
      </section>

      <section className="flex flex-col gap-5">
        <SectionHeading
          id="single-game"
          title="Single game"
          blurb="One matchup, one moment. Regular season, every season but 2023, including this season's finished weeks."
        />
        <div className="grid grid-cols-1 items-start gap-5 md:grid-cols-2">
          {singleGame.map((g) => (
            <RecordCardBase
              key={g.definition.key}
              title={g.definition.title}
              value={formatRecordValue(g.definition.key, g.value)}
              description={g.definition.description}
              holders={g.holders}
              recordKey={g.definition.key}
              leaderboard={g.leaderboard}
              shame={g.definition.shame}
            />
          ))}
        </div>
      </section>

      <section className="flex flex-col gap-5">
        <SectionHeading id="margins" title="Margins" blurb="Margin of victory is averaged over wins only, margin of defeat over losses only." />
        <Grid entries={margins} boards={boards} />
      </section>

      <section className="flex flex-col gap-5">
        <SectionHeading id="streaks" title="Streaks" />
        <Grid entries={streaks} boards={boards} />
      </section>

      <section className="flex flex-col gap-5">
        <SectionHeading
          id="luck"
          title="Luck"
          blurb="Compares each manager's weekly score against the whole league to see how many wins their scoring actually earned."
        />
        <Disclosure summary="How this is calculated">
          <p>
            Every week, we check how a manager&apos;s score would have done against the{" "}
            <em>whole league</em> that week, not just their actual opponent. Each manager gets
            partial credit for how many of the other teams they outscored (a tie counts as half a
            win), and adding that up across the season produces a &quot;would-be&quot; win total
            based purely on scoring strength, regardless of who they actually played.
          </p>
          <p className="mt-2">
            Comparing that would-be total to a manager&apos;s real win total reveals the luck:
            winning more real games than your scores earned makes you the{" "}
            <span className="font-medium text-gold-400">luckiest</span>; your scores deserving
            more wins than you actually got makes you the{" "}
            <span className="font-medium text-gold-400">unluckiest</span>. Regular season only.
          </p>
        </Disclosure>
        <Grid entries={luck} boards={boards} />
      </section>

      <section className="flex flex-col gap-5">
        <SectionHeading id="schedule" title="Schedule" blurb="Sum of every opponent's season-total points. Bigger means a tougher road." />
        <Grid entries={otherRegular} boards={boards} />
      </section>

      <section className="flex flex-col gap-5">
        <SectionHeading id="career" title="Career" blurb="Regular season, every included season combined." />
        <Grid
          entries={careerRecords}
          boards={boards}
          computed={[...computed.filter((c) => c.definition.section === "career"), ...drafterRecords]}
        />
      </section>

      <section className="flex flex-col gap-5">
        <SectionHeading id="playoffs" title="Playoffs" blurb="Winners-bracket games only." />
        <Grid
          entries={[...otherPlayoff, ...singleWeekPlayoff]}
          boards={boards}
          computed={computed.filter((c) => c.definition.section === "playoffs")}
        />
      </section>

      <section className="flex flex-col gap-5">
        <SectionHeading
          id="accolades"
          title="Accolades"
          blurb="How often each manager has done it. These badges also show on every manager's page."
        />
        <div className="grid grid-cols-1 items-start gap-5 md:grid-cols-2 lg:grid-cols-3">
          {accolades.boards.map((b) => (
            <div
              key={b.definition.key}
              className={`accolade-card flex min-w-0 flex-col gap-3 rounded-xl border bg-charcoal-700 p-5 ${
                b.definition.shame ? "border-burgundy-400/30" : "border-gold-500/25"
              }`}
            >
              <div className="flex items-center gap-3">
                <span className="text-3xl" aria-hidden="true">
                  {b.definition.icon}
                </span>
                <div>
                  <span className={`text-[11px] uppercase tracking-widest ${b.definition.shame ? "text-burgundy-200" : "text-gold-400"}`}>
                    {b.definition.shame ? "Hall of shame" : "Accolade"}
                  </span>
                  <h3 className="font-subheading text-lg text-ivory">{b.definition.title}</h3>
                  <p className="text-xs text-ivory/60">{b.definition.description}</p>
                </div>
              </div>
              {b.rows.length === 0 ? (
                <p className="text-sm text-ivory/50">Nobody yet.</p>
              ) : (
                <ol className="flex flex-col divide-y divide-gold-500/10 overflow-hidden rounded-md border border-gold-500/20 bg-charcoal-800/60" data-tap-exempt>
                  {b.rows.map((r) => (
                    <li
                      key={r.franchiseId}
                      className={`flex items-center gap-3 px-3 py-1.5 text-sm ${
                        r.rank === 1 ? (b.definition.shame ? "bg-burgundy-600/15" : "bg-gold-500/10") : ""
                      }`}
                    >
                      <span className="w-5 text-center text-xs tabular-nums text-ivory/40">{r.rank}</span>
                      <Link href={`/managers/${r.franchiseId}`} className="min-w-0 flex-1 truncate text-ivory hover:text-amber hover:underline">
                        {r.managerName}
                      </Link>
                      <span className={`tabular-nums ${r.rank === 1 ? "font-semibold text-gold-200" : "text-ivory/80"}`}>
                        {r.count}
                      </span>
                    </li>
                  ))}
                </ol>
              )}
            </div>
          ))}
        </div>
      </section>

      {awards.length > 0 && (
        <section className="flex flex-col gap-5">
          <SectionHeading id="awards" title="League awards" />
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {awards.map((a) => (
              <div key={a.id} className="flex flex-col gap-1 rounded-xl border border-gold-500/25 bg-charcoal-700 p-5">
                <span className="text-[11px] uppercase tracking-widest text-gold-400">
                  {a.year ? `${a.year} — ` : ""}
                  {a.title}
                </span>
                <span className="font-heading text-xl text-ivory">{a.managerName ?? "League"}</span>
                {a.note && <span className="text-sm text-ivory/75">{a.note}</span>}
              </div>
            ))}
          </div>
        </section>
      )}

    </div>
  );
}
