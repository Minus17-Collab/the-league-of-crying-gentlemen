import { describe, expect, it } from "vitest";
import { chunk, fetchAllRows, fetchAllRowsIn, PAGE_SIZE } from "./fetchAllRows";

/** A fake table that, like PostgREST, silently caps every response at
 * `cap` rows and serves the inclusive range [from, to]. */
function fakeTable(total: number, cap = PAGE_SIZE) {
  const rows = Array.from({ length: total }, (_, i) => ({ id: i }));
  const calls: [number, number][] = [];
  const page = (from: number, to: number) => {
    calls.push([from, to]);
    const end = Math.min(to + 1, from + cap);
    return Promise.resolve({ data: rows.slice(from, end), error: null });
  };
  return { rows, calls, page };
}

describe("fetchAllRows", () => {
  it("returns every row across pages of 1000/1000/250 (the I-02 bug: one request returned only 1000)", async () => {
    const t = fakeTable(2250);
    const out = await fetchAllRows(t.page);
    expect(out).toHaveLength(2250);
    expect(out.map((r) => r.id)).toEqual(t.rows.map((r) => r.id));
    expect(t.calls).toEqual([
      [0, 999],
      [1000, 1999],
      [2000, 2999],
      [2250, 3249],
    ]);
  });

  it("still returns every row when the server caps below the page size", async () => {
    // e.g. the hosted project's max_rows lowered to 400 in the dashboard
    const t = fakeTable(2250, 400);
    const out = await fetchAllRows(t.page);
    expect(out.map((r) => r.id)).toEqual(t.rows.map((r) => r.id));
  });

  it("stops after one empty page when the total is an exact multiple of the page size", async () => {
    const t = fakeTable(2000);
    const out = await fetchAllRows(t.page);
    expect(out).toHaveLength(2000);
    expect(t.calls).toHaveLength(3);
  });

  it("returns an empty list for an empty table", async () => {
    const t = fakeTable(0);
    expect(await fetchAllRows(t.page)).toEqual([]);
  });

  it("treats null data as an empty page", async () => {
    const out = await fetchAllRows(() => Promise.resolve({ data: null, error: null }));
    expect(out).toEqual([]);
  });

  it("throws the query error instead of returning partial data", async () => {
    const boom = new Error("gateway timeout");
    let n = 0;
    const page = (from: number, to: number) => {
      n += 1;
      if (n === 2) return Promise.resolve({ data: null, error: boom });
      return fakeTable(5000).page(from, to);
    };
    await expect(fetchAllRows(page)).rejects.toBe(boom);
  });
});

describe("fetchAllRows guards", () => {
  it("throws instead of hanging when a query ignores the range", async () => {
    const rows = [{ id: 1 }, { id: 2 }];
    await expect(fetchAllRows(() => Promise.resolve({ data: rows, error: null }))).rejects.toThrow(
      /no empty page/,
    );
  });

  it("throws when a page is larger than the requested range", async () => {
    const rows = Array.from({ length: 5 }, (_, i) => ({ id: i }));
    await expect(fetchAllRows(() => Promise.resolve({ data: rows, error: null }), 2)).rejects.toThrow(
      /got 5 rows for a 2-row range/,
    );
  });
});

describe("chunk", () => {
  it("splits into chunks of the given size with a short tail", () => {
    expect(chunk([1, 2, 3, 4, 5], 2)).toEqual([[1, 2], [3, 4], [5]]);
    expect(chunk([], 3)).toEqual([]);
  });
});

describe("fetchAllRowsIn", () => {
  it("pages each id chunk and concatenates the results", async () => {
    const ids = Array.from({ length: 250 }, (_, i) => i);
    const seen: number[][] = [];
    const out = await fetchAllRowsIn(
      ids,
      (idChunk, from, to) => {
        if (from === 0) seen.push(idChunk);
        const rows = idChunk.map((id) => ({ id }));
        return Promise.resolve({ data: rows.slice(from, to + 1), error: null });
      },
      100,
    );
    expect(seen.map((c) => c.length)).toEqual([100, 100, 50]);
    expect(out.map((r) => r.id)).toEqual(ids);
  });

  it("makes no requests for an empty id list", async () => {
    let calls = 0;
    const out = await fetchAllRowsIn([], () => {
      calls += 1;
      return Promise.resolve({ data: [], error: null });
    });
    expect(out).toEqual([]);
    expect(calls).toBe(0);
  });
});
