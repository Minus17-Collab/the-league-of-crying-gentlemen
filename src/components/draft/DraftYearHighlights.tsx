import Link from "next/link";
import { ManagerPhoto } from "@/components/ManagerPhoto";
import { managerInitials, managerPhotoSrc } from "@/lib/manager-photo";
import {
  drafterLabel,
  reportCards,
  stealAndBust,
  type ReportCard,
  type SummaryPick,
  type UndraftedGem,
  type UndraftedGems,
} from "@/lib/draft/summary";

/**
 * Per-season highlights shown between the /draft year tabs and the board:
 * steal & bust, per-manager report cards, and undrafted gems. Server
 * component — its rendered output is passed into the client DraftBoardTabs
 * as a ReactNode prop, so it needs no "use client" and no client-side
 * data fetching.
 */

const GRADIENT_CARD =
  "rounded-xl border border-gold-500/25 bg-gradient-to-br from-burgundy-800/60 via-charcoal-700 to-charcoal-800 p-5 shadow-lg shadow-black/20";
const EYEBROW = "text-[11px] uppercase tracking-widest text-gold-400";
const SECTION_HEADING = "font-subheading text-lg tracking-wide text-gold-400";

function signed(n: number): string {
  return `${n >= 0 ? "+" : ""}${n.toFixed(1)}`;
}

function StealBustCard({ pick, kind }: { pick: SummaryPick; kind: "steal" | "bust" }) {
  return (
    <div
      data-testid={kind === "steal" ? "steal-card" : "bust-card"}
      className={`${GRADIENT_CARD} w-full sm:w-[calc(50%-0.5rem)]`}
    >
      <p className={EYEBROW}>
        {kind === "steal" ? "Hall of glory · Steal of the draft" : "Hall of shame · Bust of the draft"}
      </p>
      <p className="mt-1 font-subheading text-lg text-ivory">{pick.playerName ?? "Unknown"}</p>
      <p className="mt-1 text-sm tabular-nums text-ivory/60">
        <span className="capitalize">{pick.managerName}</span>
        {` · Rd ${pick.round} (#${pick.overallPick}) · `}
        {pick.seasonPoints != null ? pick.seasonPoints.toFixed(1) : "—"}
        {` pts · ${pick.voe != null ? signed(pick.voe) : "—"} vs expected`}
      </p>
    </div>
  );
}

function ReportCardView({ card, pill }: { card: ReportCard; pill: string | null }) {
  return (
    <div
      data-testid="report-card"
      className={`${GRADIENT_CARD} flex w-full flex-col items-center gap-2 text-center sm:w-[calc(50%-0.5rem)] lg:w-[calc(33.333%-0.667rem)]`}
    >
      <ManagerPhoto
        src={managerPhotoSrc(card.managerName)}
        alt=""
        initials={managerInitials(card.managerName)}
        size="sm"
      />
      <Link
        href={`/managers/${card.franchiseId}`}
        className="font-subheading text-lg capitalize text-ivory hover:text-amber hover:underline max-md:inline-flex max-md:min-h-10 max-md:items-center"
      >
        {card.managerName}
      </Link>
      {pill != null && (
        <span className="rounded-full bg-gold-100 px-2 py-0.5 text-xs font-semibold text-gold-800">
          {pill}
        </span>
      )}
      <span className="font-heading text-4xl text-gold-300">
        <span className="sr-only">Report card grade </span>
        {card.letter}
      </span>
      <span className="text-sm text-ivory/60">
        {signed(card.score)} pts vs expected · {card.gradedPicks} picks · best:{" "}
        {card.best.playerName ?? "Unknown"}
      </span>
    </div>
  );
}

function GemList({
  title,
  rows,
  testId,
}: {
  title: string;
  rows: UndraftedGem[];
  testId: string;
}) {
  return (
    <div className={GRADIENT_CARD}>
      <h3 className="font-subheading text-lg text-ivory">{title}</h3>
      {rows.length === 0 ? (
        <p className="mt-3 text-sm text-ivory/60">None qualify yet.</p>
      ) : (
        <ul className="mt-3 flex flex-col gap-3">
          {rows.map((row) => (
            <li key={row.playerId} data-testid={testId}>
              <div className="flex items-baseline justify-between gap-3">
                <span className="min-w-0 truncate text-sm text-ivory">
                  {row.name} <span className="text-ivory/60">{row.position}</span>
                </span>
                <span className="shrink-0 text-sm tabular-nums text-ivory">
                  {row.points.toFixed(1)} pts
                </span>
              </div>
              <p className="text-xs text-ivory/60">
                Picked up by <span className="capitalize">{row.pickedUpBy}</span>, week{" "}
                {row.pickedUpWeek}
              </p>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

export function DraftYearHighlights({
  year,
  picks,
  gems,
}: {
  year: number;
  picks: SummaryPick[];
  gems: UndraftedGems | undefined;
}) {
  const { steal, bust } = stealAndBust(picks);
  const cards = reportCards(picks);
  const hasGrades = steal != null;
  const hasGems = (gems?.qbs.length ?? 0) > 0 || (gems?.flex.length ?? 0) > 0;

  return (
    <div className="flex flex-col gap-6">
      {hasGrades ? (
        <>
          <section className="flex flex-col gap-3">
            <h2 className={SECTION_HEADING}>Steal and bust</h2>
            <div className="flex flex-wrap justify-center gap-4">
              {steal != null && <StealBustCard kind="steal" pick={steal} />}
              {bust != null && <StealBustCard kind="bust" pick={bust} />}
            </div>
          </section>
          {cards.length > 0 && (
            <section className="flex flex-col gap-3">
              <h2 className={SECTION_HEADING}>Report cards</h2>
              <div className="flex flex-wrap justify-center gap-4">
                {cards.map((card) => {
                  const label = drafterLabel(cards, card);
                  const pill =
                    label === "best"
                      ? `Best drafter ${year}`
                      : label === "worst"
                        ? `Worst drafter ${year}`
                        : null;
                  return <ReportCardView key={card.franchiseId} card={card} pill={pill} />;
                })}
              </div>
            </section>
          )}
        </>
      ) : (
        <p className="text-sm text-ivory/60">
          Grades, steals, busts and report cards arrive when the season locks.
        </p>
      )}
      <section className="flex flex-col gap-3">
        <h2 className={SECTION_HEADING}>Undrafted gems</h2>
        {hasGems ? (
          <>
            <div className="grid gap-4 md:grid-cols-2">
              <GemList title="Top QBs" rows={gems?.qbs ?? []} testId="gem-qb" />
              <GemList title="Top Flex" rows={gems?.flex ?? []} testId="gem-flex" />
            </div>
            <p className="text-xs text-ivory/60">
              Points while on a league roster, for players rostered at least 4 weeks. Players
              nobody picked up aren&apos;t tracked.
            </p>
          </>
        ) : (
          <p className="text-sm text-ivory/60">No undrafted pickups qualify yet.</p>
        )}
      </section>
    </div>
  );
}
