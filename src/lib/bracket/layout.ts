import type { PlayoffMatchup } from "@/lib/data/league";

/**
 * How a bracket round connects to the round after it. "pair": each game in
 * the round feeds a child together with a sibling (2 -> 1). "straight":
 * each game feeds a child on its own (the child's other slot was a bye).
 * null: the two rounds cannot be connected cleanly, so no lines are drawn.
 */
export type BracketLink = "pair" | "straight" | null;

export interface BracketLayout {
  rounds: PlayoffMatchup[][];
  /** links[r] describes the connection from rounds[r] to rounds[r + 1]. */
  links: BracketLink[];
}

function teamIds(matchup: PlayoffMatchup): string[] {
  return [matchup.home?.teamId, matchup.away?.teamId].filter(
    (id): id is string => id != null,
  );
}

/** Lowest seed in a game; a game with no seeds sorts last. */
function lowestSeed(matchup: PlayoffMatchup): number {
  const seeds = [matchup.home?.seed, matchup.away?.seed].filter(
    (s): s is number => s != null,
  );
  return seeds.length > 0 ? Math.min(...seeds) : Number.POSITIVE_INFINITY;
}

/**
 * Reorders each round so connector lines between rounds do not cross. The
 * final keeps its order and the layout flows back from it: every earlier
 * round is arranged under the children its games feed (a game feeds a child
 * when they share a teamId — games come back in arbitrary week order), and
 * the two feeders of one child go best-seed-first, so the round feeding the
 * final ends up sorted by lowest seed. A round that does not fit "pair" or
 * "straight" keeps its input order and draws no lines for that gap. More
 * than three rounds would wrap at lg — those get no lines at all.
 */
export function layoutBracket(rounds: PlayoffMatchup[][]): BracketLayout {
  const links: BracketLink[] = new Array<BracketLink>(
    Math.max(rounds.length - 1, 0),
  ).fill(null);
  if (rounds.length <= 1 || rounds.length > 3) {
    return { rounds, links };
  }
  const ordered = rounds.map((round) => [...round]);
  for (let r = ordered.length - 2; r >= 0; r--) {
    const parents = ordered[r];
    const children = ordered[r + 1];
    const childIds = children.map((m) => new Set(teamIds(m)));
    // childrenFed[p] = the indices of the children that parent game p feeds.
    const childrenFed = parents.map((m) => {
      const ids = teamIds(m);
      const fed: number[] = [];
      childIds.forEach((ids2, ci) => {
        if (ids.some((id) => ids2.has(id))) fed.push(ci);
      });
      return fed;
    });
    // feeders[c] = the indices of the parent games feeding child c.
    const feeders = children.map((_, ci) =>
      parents.flatMap((_, pi) => (childrenFed[pi].includes(ci) ? [pi] : [])),
    );
    const everyParentFeedsOne = childrenFed.every((f) => f.length === 1);
    if (
      everyParentFeedsOne &&
      parents.length === 2 * children.length &&
      feeders.every((f) => f.length === 2)
    ) {
      links[r] = "pair";
      ordered[r] = children.flatMap((_, ci) =>
        // Stable: feeders arrive in input order, so tied seeds keep it.
        [...feeders[ci]]
          .sort((a, b) => lowestSeed(parents[a]) - lowestSeed(parents[b]))
          .map((pi) => parents[pi]),
      );
    } else if (
      everyParentFeedsOne &&
      parents.length === children.length &&
      feeders.every((f) => f.length === 1)
    ) {
      links[r] = "straight";
      ordered[r] = children.map((_, ci) => parents[feeders[ci][0]]);
    }
  }
  return { rounds: ordered, links };
}
