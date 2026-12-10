"use client";

import { useState } from "react";
import Link from "next/link";
import type { LeaderboardRowDisplay, RecordHolderDisplay } from "@/lib/data/records";
import { formatContextNumber, formatRecordValue } from "@/lib/records/format";

/**
 * One record's presentation, shared by /hall-of-fame and /records/[year].
 * Deliberately designed around N holders, not one -- ties are never
 * broken (see AGENTS.md / the site upgrade plan's "constraints to
 * preserve"), so `holders` always renders every co-holder, and the
 * component must look correct whether there's 1 holder or 5 (e.g. the
 * Longest Losing Streak record).
 */

interface Side {
  franchiseId: string;
  managerName: string;
}

/**
 * For a record about the game itself (shootout, snoozer), both teams in
 * alphabetical order so neither reads as the record holder; null for
 * every other record.
 */
function matchupSides(row: Side & { context: Record<string, unknown> }): [Side, Side] | null {
  const { context } = row;
  if (context.matchup !== true) return null;
  if (typeof context.opponentFranchiseId !== "string" || typeof context.opponentManagerName !== "string") return null;
  const a: Side = { franchiseId: row.franchiseId, managerName: row.managerName };
  const b: Side = { franchiseId: context.opponentFranchiseId, managerName: context.opponentManagerName };
  return a.managerName.localeCompare(b.managerName) <= 0 ? [a, b] : [b, a];
}

function contextLabel(context: Record<string, unknown>, sides: [Side, Side] | null = null): string {
  const parts: string[] = [];
  if (typeof context.seasonYear === "number") parts.push(`${context.seasonYear}`);
  if (typeof context.week === "number") parts.push(`Wk ${context.week}`);
  if (!sides && typeof context.opponentManagerName === "string") parts.push(`vs ${context.opponentManagerName}`);
  if (typeof context.score === "number" && typeof context.opponentScore === "number") {
    // In a matchup the scores follow the order the names are shown in.
    const swapped = sides !== null && sides[0].franchiseId === context.opponentFranchiseId;
    const [first, second] = swapped ? [context.opponentScore, context.score] : [context.score, context.opponentScore];
    parts.push(`${first.toFixed(2)}\u2013${second.toFixed(2)}`);
  }
  if (typeof context.startSeasonYear === "number" && typeof context.endSeasonYear === "number") {
    const cross = context.crossSeason === true;
    parts.push(
      cross
        ? `${context.startSeasonYear} wk${context.startWeek} \u2192 ${context.endSeasonYear} wk${context.endWeek} (cross-season)`
        : `${context.startSeasonYear}, wk ${context.startWeek}\u2013${context.endWeek}`,
    );
  }
  if (typeof context.actualWins === "number" && typeof context.wouldBeWins === "number") {
    parts.push(
      `won ${context.actualWins} real games, scores deserved about ${formatContextNumber(context.wouldBeWins as number, 1)}`,
    );
  }
  if (typeof context.wins === "number" && typeof context.losses === "number") {
    const record = context.ties
      ? `${context.wins}-${context.losses}-${context.ties}`
      : `${context.wins}-${context.losses}`;
    const games = typeof context.games === "number" ? ` (${context.games} games)` : "";
    parts.push(`${record}${games}`);
  } else if (typeof context.games === "number") {
    parts.push(`${context.games} games`);
  }
  return parts.join(" \u00b7 ");
}

function MatchupNames({ sides, className }: { sides: [Side, Side]; className: string }) {
  return (
    <span className={className}>
      <Link href={`/managers/${sides[0].franchiseId}`} className="hover:underline">
        {sides[0].managerName}
      </Link>
      <span className="font-normal text-ivory/50"> vs </span>
      <Link href={`/managers/${sides[1].franchiseId}`} className="hover:underline">
        {sides[1].managerName}
      </Link>
    </span>
  );
}

export function HoldersList({
  holders,
  shame = false,
}: {
  holders: RecordHolderDisplay[];
  /** A record nobody wants: crying face and burgundy instead of gold. */
  shame?: boolean;
}) {
  if (holders.length === 0) {
    return <p className="text-sm text-ivory/60">Not yet computed.</p>;
  }
  return (
    <div className="flex flex-col gap-2">
      {holders.map((holder, i) => {
        const sides = matchupSides(holder);
        const context = contextLabel(holder.context, sides);
        if (sides) {
          return (
            <div
              key={`${holder.franchiseId}-${i}`}
              className={`flex items-center justify-between gap-3 rounded-md border px-3 py-2 ${
                shame ? "border-burgundy-400/40 bg-burgundy-600/20" : "border-gold-500/40 bg-gold-500/10"
              }`}
            >
              <span className="flex items-center gap-2">
                <span aria-hidden="true">{shame ? "😢" : "🏆"}</span>
                <MatchupNames sides={sides} className={`text-base font-semibold ${shame ? "text-burgundy-100" : "text-amber"}`} />
              </span>
              {context && <span className="text-right text-xs text-ivory/70">{context}</span>}
            </div>
          );
        }
        return (
          <Link
            key={`${holder.franchiseId}-${i}`}
            href={`/managers/${holder.franchiseId}`}
            className={`flex items-center justify-between gap-3 rounded-md border px-3 py-2 transition-colors ${
              shame
                ? "border-burgundy-400/40 bg-burgundy-600/20 hover:border-burgundy-300 hover:bg-burgundy-600/35"
                : "border-gold-500/40 bg-gold-500/10 hover:border-amber hover:bg-gold-500/20"
            }`}
          >
            <span className="flex items-center gap-2">
              <span aria-hidden="true">{shame ? "😢" : "🏆"}</span>
              <span className={`text-base font-semibold ${shame ? "text-burgundy-100" : "text-amber"}`}>
                {holder.managerName}
              </span>
            </span>
            {context && <span className="text-right text-xs text-ivory/70">{context}</span>}
          </Link>
        );
      })}
    </div>
  );
}

function Leaderboard({
  recordKey,
  rows,
  shame,
}: {
  recordKey: string;
  rows: LeaderboardRowDisplay[];
  shame: boolean;
}) {
  return (
    <ol className="record-top5 flex flex-col divide-y divide-gold-500/10 overflow-hidden rounded-md border border-gold-500/20 bg-charcoal-800/60">
      {rows.map((row, i) => {
        const sides = matchupSides(row);
        const context = contextLabel(row.context, sides);
        const first = row.rank === 1;
        return (
          <li
            key={`${row.franchiseId}-${i}`}
            className={`flex items-center gap-3 px-3 py-2 text-sm ${first ? (shame ? "bg-burgundy-600/15" : "bg-gold-500/10") : ""}`}
          >
            <span
              className={`w-6 shrink-0 text-center text-xs font-semibold tabular-nums ${
                first ? (shame ? "text-burgundy-200" : "text-gold-300") : "text-ivory/40"
              }`}
            >
              {row.rank}
            </span>
            <span className="min-w-0 flex-1">
              {sides ? (
                <MatchupNames sides={sides} className="font-medium text-ivory" />
              ) : (
                <Link href={`/managers/${row.franchiseId}`} className="font-medium text-ivory hover:text-amber hover:underline">
                  {row.managerName}
                </Link>
              )}
              {context && <span className="block truncate text-xs text-ivory/50">{context}</span>}
            </span>
            <span className={`shrink-0 tabular-nums ${first ? "font-semibold text-gold-200" : "text-ivory/80"}`}>
              {formatRecordValue(recordKey, row.value)}
            </span>
          </li>
        );
      })}
    </ol>
  );
}

export function RecordCard({
  title,
  scope,
  value,
  description,
  holders,
  recordKey,
  leaderboard,
  shame = false,
}: {
  title: string;
  /** Eyebrow, e.g. "Regular season" / "Playoffs" -- rendered above the
   * title rather than appended to it, per the site upgrade plan's
   * Phase 2.3 ("scope note belongs on the eyebrow, not the label"). */
  scope?: string;
  value: string;
  description?: string | null;
  holders: RecordHolderDisplay[];
  /** Record key, used to format leaderboard values. */
  recordKey?: string;
  /** Top-5 list revealed when the card is clicked. */
  leaderboard?: LeaderboardRowDisplay[];
  shame?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const hasBoard = !!recordKey && !!leaderboard && leaderboard.length > 1;
  const panelId = recordKey ? `top5-${recordKey}` : undefined;

  return (
    <div
      className={`record-card flex min-w-0 flex-col gap-3 rounded-xl border bg-charcoal-700 p-5 shadow-lg shadow-black/20 transition ${
        shame ? "border-burgundy-400/30" : "border-gold-500/30"
      } ${hasBoard ? "cursor-pointer hover:-translate-y-0.5 hover:border-gold-400 hover:shadow-xl hover:shadow-black/30" : ""}`}
      onClick={(e) => {
        if (!hasBoard) return;
        if ((e.target as HTMLElement).closest("a, button")) return;
        setOpen((o) => !o);
      }}
    >
      <div className="flex flex-col gap-1">
        {scope && (
          <span className="text-[0.65rem] font-semibold uppercase tracking-widest text-ivory/50">
            {scope}
          </span>
        )}
        <div className="flex items-baseline justify-between gap-3">
          <h3 className={`font-subheading text-lg ${shame ? "text-burgundy-200" : "text-gold-400"}`}>{title}</h3>
          <span className={`text-2xl font-semibold tabular-nums ${shame ? "text-burgundy-100" : "text-gold-300"}`}>
            {value}
          </span>
        </div>
      </div>
      {description && <p className="text-xs text-ivory/60">{description}</p>}
      <HoldersList holders={holders} shame={shame} />
      {hasBoard && (
        <>
          <button
            type="button"
            aria-expanded={open}
            aria-controls={panelId}
            onClick={() => setOpen((o) => !o)}
            className="mt-auto flex items-center justify-between rounded-md px-1 pt-1 text-xs font-medium uppercase tracking-widest text-ivory/50 transition hover:text-gold-300"
          >
            <span>{open ? "Hide top 5" : "See top 5"}</span>
            <span aria-hidden="true" className={`transition-transform ${open ? "rotate-180" : ""}`}>
              ▾
            </span>
          </button>
          {open && (
            <div id={panelId}>
              <Leaderboard recordKey={recordKey} rows={leaderboard} shame={shame} />
            </div>
          )}
        </>
      )}
    </div>
  );
}
