"use client";

import { useMemo, useRef, useState } from "react";
import Link from "next/link";
import type { HeadToHeadRow } from "@/lib/data/league";
import { ManagerPhoto } from "@/components/ManagerPhoto";
import { ScrollTable } from "@/components/ScrollTable";
import { managerInitials, managerPhotoSrc } from "@/lib/manager-photo";
import {
  flip,
  highlights,
  rivalries,
  shareOf,
  shortName,
  verdict,
  type Rivalry,
} from "@/lib/h2h-rivalries";

interface Props {
  rows: HeadToHeadRow[];
}

function fmt(n: number): string {
  return n.toLocaleString(undefined, { minimumFractionDigits: 1, maximumFractionDigits: 1 });
}

function wlt(w: number, l: number, t: number): string {
  return t > 0 ? `${w}-${l}-${t}` : `${w}-${l}`;
}

/** Heatmap fill for a cell: gold when the row manager leads, burgundy when
 * they trail, stronger the more lopsided the series. */
function heat(w: number, l: number, t: number): string {
  if (w + l + t === 0) return "";
  const share = shareOf(w, l, t);
  if (share >= 0.75) return "bg-gold-500/30 text-gold-100";
  if (share > 0.5) return "bg-gold-500/12 text-ivory";
  if (share === 0.5) return "bg-charcoal-600/60 text-ivory/80";
  if (share > 0.25) return "bg-burgundy-600/25 text-ivory/80";
  return "bg-burgundy-600/50 text-burgundy-100";
}

function emptyRivalry(a: HeadToHeadRow, b: HeadToHeadRow): Rivalry {
  return {
    aId: a.franchiseId,
    aName: a.managerName,
    bId: b.franchiseId,
    bName: b.managerName,
    games: 0,
    aWins: 0,
    bWins: 0,
    ties: 0,
    aPoints: 0,
    bPoints: 0,
  };
}

function HighlightCard({
  label,
  blurb,
  r,
  onPick,
}: {
  label: string;
  blurb: string;
  r?: Rivalry;
  onPick: (r: Rivalry) => void;
}) {
  if (!r) return null;
  return (
    <button
      type="button"
      onClick={() => onPick(r)}
      className="rivalry-highlight group flex flex-col gap-2 rounded-xl border border-gold-500/25 bg-charcoal-700 p-5 text-left transition hover:-translate-y-0.5 hover:border-gold-400 hover:shadow-lg hover:shadow-black/30"
    >
      <span className="text-[11px] uppercase tracking-widest text-gold-400">{label}</span>
      <span className="font-subheading text-lg text-ivory">
        {r.aName} <span className="text-ivory/40">vs</span> {r.bName}
      </span>
      <span className="text-sm text-ivory/60">
        <span className="tabular-nums text-ivory">{wlt(r.aWins, r.bWins, r.ties)}</span> · {blurb}
      </span>
      <span className="mt-auto text-xs text-ivory/40 transition group-hover:text-gold-300">
        Open the face-off →
      </span>
    </button>
  );
}

function Side({
  id,
  name,
  wins,
  points,
  games,
  leading,
  label,
}: {
  id: string;
  name: string;
  wins: number;
  points: number;
  games: number;
  leading: boolean;
  label: string;
}) {
  return (
    <div className="flex flex-col items-center gap-3 text-center" data-tap-exempt>
      <div className={leading ? "rounded-full shadow-[0_0_30px_rgba(198,166,100,0.45)]" : "opacity-80"}>
        <ManagerPhoto src={managerPhotoSrc(name)} alt={name} initials={managerInitials(name)} />
      </div>
      <Link href={`/managers/${id}`} className="font-subheading text-xl text-ivory hover:text-amber">
        {name}
      </Link>
      <span
        className={`rounded-full px-3 py-0.5 text-xs font-medium ${
          leading ? "bg-gold-500/20 text-gold-300" : "bg-charcoal-600 text-ivory/60"
        }`}
      >
        {label}
      </span>
      <div className={`font-subheading text-6xl font-semibold tabular-nums ${leading ? "text-gold-300" : "text-ivory/70"}`}>
        {wins}
      </div>
      {games > 0 && (
        <div className="text-xs text-ivory/50">
          <span className="tabular-nums text-ivory/80">{fmt(points / games)}</span> pts per meeting
        </div>
      )}
    </div>
  );
}

export function HeadToHeadMatrix({ rows }: Props) {
  const [showRetired, setShowRetired] = useState(false);
  const visibleRows = useMemo(
    () => rows.filter((r) => !r.isRetired || showRetired),
    [rows, showRetired],
  );
  const list = useMemo(() => rivalries(visibleRows), [visibleRows]);
  const top = useMemo(() => highlights(list), [list]);

  const [pair, setPair] = useState<{ a: string; b: string } | null>(null);
  const faceOffRef = useRef<HTMLElement>(null);

  const defaultPair = top.closest ?? top.mostPlayed;
  // Fall back to the default pair when the picked one is no longer visible
  // (e.g. a retired manager was picked, then retired managers were hidden).
  const pickedVisible =
    pair !== null &&
    visibleRows.some((r) => r.franchiseId === pair.a) &&
    visibleRows.some((r) => r.franchiseId === pair.b);
  const aId = pickedVisible ? pair.a : (defaultPair?.aId ?? visibleRows[0]?.franchiseId);
  const bId = pickedVisible ? pair.b : (defaultPair?.bId ?? visibleRows[1]?.franchiseId);
  const aRow = visibleRows.find((r) => r.franchiseId === aId);
  const bRow = visibleRows.find((r) => r.franchiseId === bId);

  let current: Rivalry | undefined;
  if (aRow && bRow && aRow.franchiseId !== bRow.franchiseId) {
    const found = list.find(
      (r) => (r.aId === aRow.franchiseId && r.bId === bRow.franchiseId) || (r.aId === bRow.franchiseId && r.bId === aRow.franchiseId),
    );
    current = found ? (found.aId === aRow.franchiseId ? found : flip(found)) : emptyRivalry(aRow, bRow);
  }

  function pick(a: string, b: string, scroll = true) {
    setPair({ a, b });
    if (scroll) faceOffRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
  }

  const ids = visibleRows.map((r) => r.franchiseId);
  const selectClass =
    "w-full rounded-md border border-gold-500/30 bg-charcoal-800 px-3 py-2 text-sm text-ivory focus:border-gold-400 max-md:min-h-10";

  return (
    <div className="flex flex-col gap-12">
      <section aria-label="Headline rivalries" className="grid gap-4 md:grid-cols-3">
        <HighlightCard
          label="Most lopsided"
          blurb={top.mostLopsided ? verdict(top.mostLopsided.aWins, top.mostLopsided.bWins, top.mostLopsided.ties).toLowerCase() : ""}
          r={top.mostLopsided}
          onPick={(r) => pick(r.aId, r.bId)}
        />
        <HighlightCard
          label="Closest rivalry"
          blurb={
            top.closest
              ? top.closest.aWins === top.closest.bWins
                ? "dead even"
                : `separated by ${Math.abs(top.closest.aWins - top.closest.bWins)}`
              : ""
          }
          r={top.closest}
          onPick={(r) => pick(r.aId, r.bId)}
        />
        <HighlightCard
          label="Most played"
          blurb={top.mostPlayed ? `${top.mostPlayed.games} meetings` : ""}
          r={top.mostPlayed}
          onPick={(r) => pick(r.aId, r.bId)}
        />
      </section>

      {aRow && bRow && (
        <section
          ref={faceOffRef}
          aria-labelledby="faceoff-heading"
          className="face-off scroll-mt-24 overflow-hidden rounded-2xl border-2 border-gold-400/60 bg-gradient-to-br from-burgundy-800/60 via-charcoal-700 to-charcoal-800 shadow-xl shadow-black/30"
        >
          <div className="flex flex-wrap items-center justify-between gap-4 border-b border-gold-500/20 px-6 py-4">
            <h2 id="faceoff-heading" className="font-heading text-2xl tracking-wide text-gold-300">
              Face-off
            </h2>
            <div className="flex w-full flex-col items-center gap-2 text-sm sm:w-auto sm:flex-row">
              <label className="sr-only" htmlFor="h2h-a">
                First manager
              </label>
              <select
                id="h2h-a"
                value={aRow.franchiseId}
                onChange={(e) => pick(e.target.value, e.target.value === bRow.franchiseId ? aRow.franchiseId : bRow.franchiseId, false)}
                className={selectClass}
              >
                {visibleRows.map((r) => (
                  <option key={r.franchiseId} value={r.franchiseId}>
                    {r.managerName}
                  </option>
                ))}
              </select>
              <span className="text-ivory/40">vs</span>
              <label className="sr-only" htmlFor="h2h-b">
                Second manager
              </label>
              <select
                id="h2h-b"
                value={bRow.franchiseId}
                onChange={(e) => pick(e.target.value === aRow.franchiseId ? bRow.franchiseId : aRow.franchiseId, e.target.value, false)}
                className={selectClass}
              >
                {visibleRows.map((r) => (
                  <option key={r.franchiseId} value={r.franchiseId}>
                    {r.managerName}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {current && (
            <div className="grid items-center gap-6 px-6 py-8 md:grid-cols-[1fr_auto_1fr]">
              <Side
                id={current.aId}
                name={current.aName}
                wins={current.aWins}
                points={current.aPoints}
                games={current.games}
                leading={current.aWins > current.bWins}
                label={verdict(current.aWins, current.bWins, current.ties)}
              />
              <div className="flex flex-col items-center gap-2 text-center">
                <span className="font-heading text-3xl text-gold-500/70">VS</span>
                <span className="text-xs uppercase tracking-widest text-ivory/50">
                  {current.games === 0
                    ? "Never met"
                    : `${current.games} meeting${current.games === 1 ? "" : "s"}${current.ties ? ` · ${current.ties} tie${current.ties === 1 ? "" : "s"}` : ""}`}
                </span>
                {current.games > 0 && (
                  <div
                    className="mt-2 flex h-2 w-40 overflow-hidden rounded-full bg-burgundy-700"
                    role="img"
                    aria-label={`${current.aName} has won ${Math.round(shareOf(current.aWins, current.bWins, current.ties) * 100)}% of meetings`}
                  >
                    <div
                      className="h-full bg-gold-400"
                      style={{ width: `${shareOf(current.aWins, current.bWins, current.ties) * 100}%` }}
                    />
                  </div>
                )}
                {current.games > 0 && (
                  <span className="text-xs text-ivory/50">
                    Total points <span className="tabular-nums text-ivory/80">{fmt(current.aPoints)}</span> –{" "}
                    <span className="tabular-nums text-ivory/80">{fmt(current.bPoints)}</span>
                  </span>
                )}
              </div>
              <Side
                id={current.bId}
                name={current.bName}
                wins={current.bWins}
                points={current.bPoints}
                games={current.games}
                leading={current.bWins > current.aWins}
                label={verdict(current.bWins, current.aWins, current.ties)}
              />
            </div>
          )}
        </section>
      )}

      <section aria-labelledby="matrix-heading" className="flex flex-col gap-4">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div className="flex flex-col gap-1">
            <h2 id="matrix-heading" className="font-subheading text-2xl text-gold-400">
              Every matchup
            </h2>
            <p className="text-sm text-ivory/60">
              Read across: each row is that manager&apos;s record against the column. Click any record to open the face-off.
              {!showRetired && " Overall includes games against retired managers."}
            </p>
          </div>
          <div className="flex items-center gap-5 text-xs text-ivory/60">
            <span className="flex items-center gap-1.5">
              <span className="h-3 w-3 rounded-sm bg-gold-500/30" aria-hidden="true" /> Winning
            </span>
            <span className="flex items-center gap-1.5">
              <span className="h-3 w-3 rounded-sm bg-burgundy-600/50" aria-hidden="true" /> Losing
            </span>
            <label className="flex items-center gap-2 text-sm text-ivory">
              <input
                type="checkbox"
                checked={showRetired}
                onChange={(e) => setShowRetired(e.target.checked)}
                className="h-4 w-4 accent-gold-500"
              />
              Show retired managers
            </label>
          </div>
        </div>

        <ScrollTable
          fade
          fadeFromClassName="from-charcoal-700"
          fadeClassName="inset-y-px right-px rounded-r-xl"
          className="max-w-full rounded-xl border border-gold-500/30 bg-charcoal-700"
        >
          <table className="h2h-matrix w-full border-collapse text-sm text-ivory">
            <caption className="sr-only">Head-to-head regular season records between franchises</caption>
            <thead>
              <tr className="border-b border-gold-500/30 bg-charcoal-600">
                <th scope="col" className="sticky left-0 z-10 bg-charcoal-600 px-4 py-3 text-left text-xs font-medium uppercase tracking-wider text-ivory/60">
                  Manager
                </th>
                {visibleRows.map((r) => (
                  <th
                    key={r.franchiseId}
                    scope="col"
                    title={r.managerName}
                    className="whitespace-nowrap px-2 py-3 text-center text-xs font-medium text-ivory/70"
                  >
                    {shortName(r.managerName)}
                  </th>
                ))}
                <th scope="col" className="whitespace-nowrap border-l border-gold-500/30 px-4 py-3 text-center text-xs font-medium uppercase tracking-wider text-gold-300">
                  Overall
                </th>
              </tr>
            </thead>
            <tbody>
              {visibleRows.map((row) => (
                <tr key={row.franchiseId} className="border-b border-charcoal-600/70 last:border-0">
                  <th scope="row" className="sticky left-0 z-10 whitespace-nowrap bg-charcoal-700 px-4 py-2 text-left font-normal">
                    <Link href={`/managers/${row.franchiseId}`} className="font-medium hover:text-amber hover:underline">
                      {row.managerName}
                    </Link>
                    {row.isRetired && <span className="ml-1 text-xs text-ivory/50">(retired)</span>}
                  </th>
                  {ids.map((colId) => {
                    if (row.franchiseId === colId) {
                      return (
                        <td key={colId} className="bg-charcoal-800/60 px-2 py-2 text-center text-ivory/20" aria-label="Same manager">
                          ·
                        </td>
                      );
                    }
                    const c = row.cells.get(colId);
                    const w = c?.wins ?? 0;
                    const l = c?.losses ?? 0;
                    const t = c?.ties ?? 0;
                    const isCurrent = current && row.franchiseId === current.aId && colId === current.bId;
                    const colName = visibleRows.find((r) => r.franchiseId === colId)?.managerName ?? "";
                    return (
                      <td key={colId} className="p-1 text-center">
                        {w + l + t === 0 ? (
                          <span className="text-ivory/25">—</span>
                        ) : (
                          <button
                            type="button"
                            onClick={() => pick(row.franchiseId, colId)}
                            title={`${row.managerName} vs ${colName}: ${fmt(c?.pointsFor ?? 0)}–${fmt(c?.pointsAgainst ?? 0)} points`}
                            aria-label={`${row.managerName} vs ${colName}, ${wlt(w, l, t)}. Open face-off`}
                            className={`w-full rounded-md px-2 py-1.5 tabular-nums transition hover:ring-1 hover:ring-gold-400 ${heat(w, l, t)} ${isCurrent ? "ring-2 ring-gold-300" : ""}`}
                          >
                            {wlt(w, l, t)}
                          </button>
                        )}
                      </td>
                    );
                  })}
                  <td
                    className="whitespace-nowrap border-l border-gold-500/30 px-4 py-2 text-center font-semibold tabular-nums text-gold-200"
                    title={`${fmt(row.pointsFor)}–${fmt(row.pointsAgainst)} points`}
                  >
                    {wlt(row.totalWins, row.totalLosses, row.totalTies)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </ScrollTable>
      </section>
    </div>
  );
}
