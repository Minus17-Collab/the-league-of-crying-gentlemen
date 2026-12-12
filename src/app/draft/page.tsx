import type { Metadata } from "next";
import type { ReactNode } from "react";
import { getDraftBoard, getUndraftedGemsByYear } from "@/lib/data/league";
import { DraftBoardTabs } from "@/components/DraftBoardTabs";
import { DraftYearHighlights } from "@/components/draft/DraftYearHighlights";
import { Disclosure } from "@/components/Disclosure";

export const metadata: Metadata = {
  title: "Draft History",
  description: "Every pick, every steal, every regret.",
};

export default async function DraftPage() {
  const [picks, gemsByYear] = await Promise.all([getDraftBoard(), getUndraftedGemsByYear()]);
  const years = [...new Set(picks.map((p) => p.year))].sort((a, b) => b - a);

  if (years.length === 0) {
    return (
      <div className="flex flex-col gap-6">
        <h1 className="font-heading text-3xl tracking-wide text-gold-300">Draft History</h1>
        <p className="text-sm text-ivory/75">No draft data has been recorded yet.</p>
      </div>
    );
  }

  // Rendered React elements cross the server/client boundary as data, so
  // the client-side tabs can place the server-rendered highlights without
  // importing them (see Next docs "The Server and Client Boundary").
  const highlightsByYear: Record<number, ReactNode> = {};
  for (const year of years) {
    highlightsByYear[year] = (
      <DraftYearHighlights
        year={year}
        picks={picks.filter((p) => p.year === year)}
        gems={gemsByYear.get(year)}
      />
    );
  }

  return (
    <div className="flex flex-col gap-6">
      <div>
        <h1 className="font-heading text-3xl tracking-wide text-gold-300">Draft History</h1>
        <p className="mt-2 max-w-2xl text-ivory/75">Every pick, every steal, every regret.</p>
        <div className="mt-3 max-w-2xl">
          <Disclosure summary="How the grades work">
            <p>
              <strong className="text-gold-300">Regrade</strong> compares a pick&apos;s actual
              season points to the expected value for that positional draft slot (QB1, RB2, …),
              pooled from this league&apos;s own draft history and scaled to each season&apos;s
              scoring level; letter grades curve VOE among the same position in the same season.
              A drafted player who never made a league roster is graded on what he actually
              scored that season (0 if he never played). Expected values are learned from
              every season that counts toward all-time records; 2023, an archive season with
              different scoring, is graded only against itself.{" "}
              <strong className="text-gold-300">Draft Night Grade</strong> is curved against
              market ADP at the time of the draft and is approximate. See the manager pages for
              per-franchise best picks. Report cards add up each manager&apos;s VOE for the
              season, so early-round hits and busts count most, then curve the managers
              against each other: the best draft of the year gets an A+, the worst an F.
            </p>
            <p className="mt-2">
              Picks with no player name were either keeper picks or have not yet been resolved to
              a player record.
            </p>
          </Disclosure>
        </div>
      </div>
      <DraftBoardTabs picks={picks} years={years} highlightsByYear={highlightsByYear} />
    </div>
  );
}
