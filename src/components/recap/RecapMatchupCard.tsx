"use client";

import Image from "next/image";
import Link from "next/link";
import { useState } from "react";
import { firstName } from "@/lib/home/thisSeason";
import { managerInitials, managerPhotoSrc } from "@/lib/manager-photo";
import { formatContextNumber } from "@/lib/records/format";
import type { RecapSide, WeekRecapMatchup } from "@/lib/data/league";

/**
 * One matchup on a weekly recap page, in the owner's card style. Client
 * component only because the photo falls back to initials on error, the
 * same trick ManagerPhoto uses (its smallest size is 64px; sides here
 * are 40px). All props are plain data.
 */

const CARD =
  "min-w-0 rounded-xl border border-gold-500/25 bg-gradient-to-br from-burgundy-800/60 via-charcoal-700 to-charcoal-800 p-5 shadow-lg shadow-black/20";

/** 40px photo with an initials fallback so a missing file never shows
 * a broken image. */
function SidePhoto({ name }: { name: string }) {
  const [errored, setErrored] = useState(false);
  if (errored) {
    return (
      <div
        role="img"
        aria-label={name}
        className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full border-2 border-gold-500 bg-burgundy-800 text-xs font-semibold text-gold-300"
      >
        {managerInitials(name)}
      </div>
    );
  }
  return (
    <Image
      src={managerPhotoSrc(name)}
      alt={name}
      width={40}
      height={40}
      className="h-10 w-10 shrink-0 rounded-full border-2 border-gold-500 object-cover"
      onError={() => setErrored(true)}
    />
  );
}

function recordText(record: RecapSide["record"]): string {
  return record.ties > 0
    ? `${record.wins}-${record.losses}-${record.ties}`
    : `${record.wins}-${record.losses}`;
}

function Side({
  side,
  won,
  align,
}: {
  side: RecapSide;
  won: boolean;
  align: "left" | "right";
}) {
  const tone = won ? "text-gold-300" : "text-ivory/60";
  return (
    <div className={`min-w-0 flex-1 basis-0 ${align === "right" ? "text-right" : ""}`}>
      <div className={`flex items-center gap-3 ${align === "right" ? "flex-row-reverse" : ""}`}>
        <SidePhoto name={side.managerName} />
        <div className="min-w-0">
          <Link
            href={`/managers/${side.franchiseId}`}
            className={`block truncate font-subheading text-sm capitalize hover:text-amber hover:underline ${tone}`}
          >
            {side.managerName}
          </Link>
          <p className="truncate text-xs text-ivory/50">{side.teamName}</p>
        </div>
      </div>
      <div
        className={`mt-2 flex items-baseline gap-2 ${align === "right" ? "justify-end" : ""}`}
      >
        <span
          data-testid="recap-score"
          className={`text-2xl font-medium tabular-nums ${tone}`}
        >
          {formatContextNumber(side.score, 1)}
        </span>
        <span data-testid="recap-record" className="text-xs tabular-nums text-ivory/50">
          {recordText(side.record)}
        </span>
      </div>
    </div>
  );
}

export function RecapMatchupCard({ matchup }: { matchup: WeekRecapMatchup }) {
  const tied = matchup.winnerFranchiseId === null;
  const homeWon = matchup.winnerFranchiseId === matchup.home.franchiseId;
  const awayWon = matchup.winnerFranchiseId === matchup.away.franchiseId;
  const winner = homeWon ? matchup.home : matchup.away;
  const tag = matchup.isPlayoff
    ? matchup.playoffBracket === "winners"
      ? "Winners bracket"
      : "Consolation"
    : null;

  return (
    <div data-testid="recap-matchup" className={CARD}>
      {tag !== null && (
        <p className="mb-3 text-center text-[11px] uppercase tracking-widest text-ivory/40">
          {tag}
        </p>
      )}
      <div className="flex items-start justify-between gap-3">
        <Side side={matchup.home} won={homeWon} align="left" />
        <Side side={matchup.away} won={awayWon} align="right" />
      </div>
      <p className="mt-3 text-center text-sm text-ivory/60">
        {tied ? (
          "Tied"
        ) : (
          <>
            <span className="capitalize">{firstName(winner.managerName)}</span>
            {` by ${formatContextNumber(matchup.margin, 1)}`}
          </>
        )}
      </p>
    </div>
  );
}
