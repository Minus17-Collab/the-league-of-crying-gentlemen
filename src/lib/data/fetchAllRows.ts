/**
 * Read every row of a query, page by page.
 *
 * PostgREST caps a single response at `max_rows` (1,000 on this project, see
 * supabase/config.toml), and a capped response is NOT an error: the extra
 * rows are silently dropped. Any read of a table that grows each week
 * (lineup_entries, matchups, draft_picks, players, stat_lines,
 * draft_pick_grades) must go through this helper.
 *
 * `buildPage` must return a fresh query for the given inclusive range and
 * must apply `.order(...)` on a unique column so pages don't overlap or skip
 * rows. Pages are separate requests, not one snapshot: a sync that rewrites
 * the table mid-read can still skip or repeat rows, which is acceptable for a
 * static build.
 */

export const PAGE_SIZE = 1000;

/** Hard stop so a query that forgets `.range()` fails instead of hanging. */
export const MAX_PAGES = 10_000;

export interface PageResult<T> {
  data: T[] | null;
  error: unknown;
}

export async function fetchAllRows<T>(
  buildPage: (from: number, to: number) => PromiseLike<PageResult<T>>,
  pageSize: number = PAGE_SIZE,
): Promise<T[]> {
  const rows: T[] = [];
  for (let pages = 1; ; pages += 1) {
    if (pages > MAX_PAGES) {
      throw new Error(
        `fetchAllRows: no empty page after ${MAX_PAGES} pages. Does the query apply .range(from, to)?`,
      );
    }
    const from = rows.length;
    const to = from + pageSize - 1;
    const { data, error } = await buildPage(from, to);
    if (error) throw error;
    const page = data ?? [];
    if (page.length > to - from + 1) {
      throw new Error(
        `fetchAllRows: got ${page.length} rows for a ${pageSize}-row range. Does the query apply .range(from, to)?`,
      );
    }
    // Advance by what actually came back and stop only on an empty page.
    // If the hosted project's max_rows were ever below pageSize, every page
    // would come back "short"; stopping there (or stepping by pageSize)
    // would silently drop rows again. Costs one extra request per read.
    if (page.length === 0) return rows;
    rows.push(...page);
  }
}

/** Split a list into chunks, so long `.in(...)` filters stay well under URL
 * length limits. */
export function chunk<T>(items: readonly T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}

/** Page through a query for each chunk of ids and concatenate the results. */
export async function fetchAllRowsIn<T, Id>(
  ids: readonly Id[],
  buildPage: (idChunk: Id[], from: number, to: number) => PromiseLike<PageResult<T>>,
  chunkSize = 100,
): Promise<T[]> {
  const results = await Promise.all(
    chunk(ids, chunkSize).map((idChunk) =>
      fetchAllRows<T>((from, to) => buildPage(idChunk, from, to)),
    ),
  );
  return results.flat();
}
