"use client";

import { useState, useMemo } from "react";
import Link from "next/link";
import { ScrollTable } from "@/components/ScrollTable";
import type { TeamSeasonRecord } from "@/lib/data/league";

type SortKey = "finalRank" | "name" | "managerName" | "record" | "pointsFor" | "pointsAgainst" | "playoffSeed";

interface Props {
  standings: TeamSeasonRecord[];
  /** Season is finished: show medals for the top three final ranks. */
  isFinal?: boolean;
  /** Teams that played in the winners bracket; their seed gets a gold pill
   * (none do when this is missing or empty).
   * Taken from the bracket itself, not the seed number, because ESPN seeds
   * don't always match who actually made the bracket. */
  playoffTeamIds?: string[];
}

const MEDAL: Record<number, { icon: string; label: string; row: string; stickyCell: string }> = {
  1: {
    icon: "🏆",
    label: "Champion",
    row: "bg-gold-500/12 shadow-[inset_3px_0_0_var(--color-gold-400)]",
    stickyCell: "bg-[color-mix(in_srgb,var(--color-gold-500)_12%,var(--color-charcoal-700))]",
  },
  2: {
    icon: "🥈",
    label: "Runner-up",
    row: "shadow-[inset_3px_0_0_var(--color-silver)]",
    stickyCell: "bg-charcoal-700",
  },
  3: {
    icon: "🥉",
    label: "Third place",
    row: "shadow-[inset_3px_0_0_var(--color-bronze)]",
    stickyCell: "bg-charcoal-700",
  },
};

function winPct(w: number, l: number, t: number): number {
  const total = w + l + t;
  if (total === 0) return 0;
  return (w + t * 0.5) / total;
}

export function SortableStandings({ standings, isFinal = false, playoffTeamIds }: Props) {
  const [sort, setSort] = useState<{ key: SortKey; asc: boolean }>({ key: "finalRank", asc: true });

  // Until a season is final ESPN has no final rank, so rank teams by
  // record, then points for, the same order the league table uses.
  const liveRank = useMemo(() => {
    const order = [...standings].sort(
      (a, b) =>
        winPct(b.wins, b.losses, b.ties) - winPct(a.wins, a.losses, a.ties) ||
        b.pointsFor - a.pointsFor,
    );
    return new Map(order.map((t, i) => [t.teamId, i + 1]));
  }, [standings]);
  const rankOf = (t: TeamSeasonRecord): number | null => t.finalRank ?? liveRank.get(t.teamId) ?? null;

  const sorted = useMemo(() => {
    const { key, asc } = sort;
    const next = [...standings];
    next.sort((a, b) => {
      let cmp = 0;
      switch (key) {
        case "finalRank":
          cmp =
            (a.finalRank ?? liveRank.get(a.teamId) ?? Infinity) -
            (b.finalRank ?? liveRank.get(b.teamId) ?? Infinity);
          break;
        case "name":
          cmp = a.name.localeCompare(b.name);
          break;
        case "managerName":
          cmp = a.managerName.localeCompare(b.managerName);
          break;
        case "record":
          cmp = winPct(a.wins, a.losses, a.ties) - winPct(b.wins, b.losses, b.ties);
          if (cmp === 0) cmp = a.wins - b.wins;
          break;
        case "pointsFor":
          cmp = a.pointsFor - b.pointsFor;
          break;
        case "pointsAgainst":
          cmp = a.pointsAgainst - b.pointsAgainst;
          break;
        case "playoffSeed":
          cmp = (a.playoffSeed ?? Infinity) - (b.playoffSeed ?? Infinity);
          break;
      }
      return asc ? cmp : -cmp;
    });
    return next;
  }, [standings, sort, liveRank]);

  const maxPointsFor = Math.max(...standings.map((t) => t.pointsFor));

  function header(key: SortKey, label: string, numeric = false, stickyCol = false) {
    const active = sort.key === key;
    return (
      <th
        scope="col"
        className={`px-4 py-3${stickyCol ? " sticky -left-6 z-10 bg-charcoal-600 md:static md:bg-transparent" : ""}`}
        aria-sort={active ? (sort.asc ? "ascending" : "descending") : undefined}
      >
        <button
          onClick={() => setSort({ key, asc: active ? !sort.asc : true })}
          className={`flex w-full items-center gap-1 text-xs font-medium uppercase tracking-wider ${numeric ? "justify-end" : ""} ${active ? "text-gold-300" : "text-ivory/60"} hover:text-amber`}
          aria-pressed={active}
        >
          {label}
          {active && <span aria-hidden="true">{sort.asc ? "▲" : "▼"}</span>}
        </button>
      </th>
    );
  }

  return (
    <ScrollTable fade fadeFromClassName="from-charcoal-800" wrapperClassName="-mx-6" className="max-w-full px-6">
      <table className="w-full min-w-[44rem] border-collapse overflow-clip rounded-lg border border-gold-500/30 bg-charcoal-700 text-sm text-ivory">
      <caption className="sr-only">Season standings</caption>
      <thead>
        <tr className="border-b border-gold-500/30 bg-charcoal-600 text-left">
          {header("finalRank", "Rank")}
          {header("name", "Team", false, true)}
          {header("managerName", "Manager")}
          {header("record", "Record", true)}
          {header("pointsFor", "Points For", true)}
          {header("pointsAgainst", "Points Against", true)}
          {header("playoffSeed", "Playoff Seed", true)}
        </tr>
      </thead>
      <tbody>
        {sorted.map((team) => {
          const medal = isFinal && team.finalRank != null ? MEDAL[team.finalRank] : undefined;
          return (
            <tr
              key={team.teamId}
              className={`group border-b border-charcoal-600 transition-colors last:border-0 hover:bg-charcoal-600/50 ${medal?.row ?? ""}`}
            >
              <th
                scope="row"
                className="px-4 py-3 text-left font-medium tabular-nums"
              >
                <span className="inline-flex items-center gap-2">
                  <span className={team.finalRank === 1 && isFinal ? "text-gold-300" : ""}>
                    {rankOf(team) ?? "—"}
                  </span>
                  {medal && (
                    <span role="img" aria-label={medal.label} title={medal.label}>
                      {medal.icon}
                    </span>
                  )}
                </span>
              </th>
              <td
                className={`sticky -left-6 z-10 px-4 py-3 transition-colors group-hover:bg-[color-mix(in_srgb,var(--color-charcoal-600)_50%,var(--color-charcoal-700))] ${medal?.stickyCell ?? "bg-charcoal-700"} ${medal ? "font-semibold text-ivory" : ""} md:static md:bg-transparent md:group-hover:bg-transparent`}
              >
                {team.name.trim()}
              </td>
              <td className="px-4 py-3">
                <Link
                  href={`/managers/${team.franchiseId}`}
                  className="text-ivory/75 underline decoration-gold-500/30 underline-offset-2 hover:text-amber hover:decoration-amber"
                >
                  {team.managerName}
                </Link>
              </td>
              <td className="px-4 py-3 text-right tabular-nums">
                {team.wins}-{team.losses}
                {team.ties ? `-${team.ties}` : ""}
              </td>
              <td
                className={`px-4 py-3 text-right tabular-nums ${team.pointsFor === maxPointsFor ? "font-semibold text-gold-300" : ""}`}
                title={team.pointsFor === maxPointsFor ? "Most points this season" : undefined}
              >
                {team.pointsFor.toFixed(1)}
              </td>
              <td className="px-4 py-3 text-right tabular-nums">{team.pointsAgainst.toFixed(1)}</td>
              <td className="px-4 py-3 text-right">
                {team.playoffSeed != null &&
                playoffTeamIds?.includes(team.teamId) ? (
                  <span className="inline-block min-w-8 rounded-full border border-gold-500/30 px-2 py-0.5 text-center text-xs tabular-nums text-gold-300">
                    #{team.playoffSeed}
                  </span>
                ) : (
                  <span className="text-xs tabular-nums text-ivory/40">
                    {team.playoffSeed != null ? `#${team.playoffSeed}` : "—"}
                  </span>
                )}
              </td>
            </tr>
          );
        })}
      </tbody>
    </table>
    </ScrollTable>
  );
}
