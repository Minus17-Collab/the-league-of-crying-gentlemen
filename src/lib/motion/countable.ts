/**
 * FX1 number counters: parse a formatted record/stat value into the
 * pieces a count-up animation re-renders frame by frame — prefix,
 * magnitude, decimals, thousands grouping and suffix. Anything that
 * isn't a plain formatted number ("41-29", "A+", "—", "Josh Allen")
 * returns null and is left static by CountUp.
 */

export interface Countable {
  prefix: string;
  value: number;
  decimals: number;
  grouped: boolean;
  suffix: string;
}

const COUNTABLE = /^([+-]?)(\d{1,3}(?:,\d{3})+|\d+)(?:\.(\d+))?(%| wins)?$/;

export function parseCountable(text: string): Countable | null {
  const m = COUNTABLE.exec(text);
  if (!m) return null;
  const [, prefix, digits, decimals = "", suffix = ""] = m;
  return {
    prefix,
    value: Number(digits.replace(/,/g, "") + (decimals ? `.${decimals}` : "")),
    decimals: decimals.length,
    grouped: digits.includes(","),
    suffix,
  };
}

export function formatCountFrame(c: Countable, progress: number): string {
  const scale = 10 ** c.decimals;
  // Truncate, never round up: a mid-count frame must never show the
  // final value early ("12,345" at 50% is "6,172", not "6,173"). At
  // progress 1 the stored value formats exactly, so every parsed text
  // round-trips. The 1e-6 epsilon absorbs float error from the multiply
  // (917.28 * 100 may land a hair under 91728).
  const v =
    progress >= 1 ? c.value : Math.floor(c.value * progress * scale + 1e-6) / scale;
  const formatted = v.toLocaleString("en-US", {
    minimumFractionDigits: c.decimals,
    maximumFractionDigits: c.decimals,
    useGrouping: c.grouped,
  });
  return `${c.prefix}${formatted}${c.suffix}`;
}

export function easeOutCubic(t: number): number {
  return 1 - (1 - t) ** 3;
}
