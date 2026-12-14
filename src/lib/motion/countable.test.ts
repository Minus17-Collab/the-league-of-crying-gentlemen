import { describe, expect, it } from "vitest";
import { easeOutCubic, formatCountFrame, parseCountable } from "./countable";

function parse(input: string) {
  const c = parseCountable(input);
  if (c === null) throw new Error(`expected ${JSON.stringify(input)} to parse`);
  return c;
}

describe("parseCountable", () => {
  it.each([
    ["1,834.56", { prefix: "", value: 1834.56, decimals: 2, grouped: true, suffix: "" }],
    ["12", { prefix: "", value: 12, decimals: 0, grouped: false, suffix: "" }],
    ["12,345", { prefix: "", value: 12345, decimals: 0, grouped: true, suffix: "" }],
    ["62.5%", { prefix: "", value: 62.5, decimals: 1, grouped: false, suffix: "%" }],
    ["+2.35 wins", { prefix: "+", value: 2.35, decimals: 2, grouped: false, suffix: " wins" }],
    ["-1.07 wins", { prefix: "-", value: 1.07, decimals: 2, grouped: false, suffix: " wins" }],
    ["4.5", { prefix: "", value: 4.5, decimals: 1, grouped: false, suffix: "" }],
    ["0", { prefix: "", value: 0, decimals: 0, grouped: false, suffix: "" }],
  ] as const)("parses %s", (input, expected) => {
    expect(parseCountable(input)).toEqual(expected);
  });

  it.each(["A+", "B-", "—", "8-3", "3-11-1", "1st", "", "Josh Allen"])(
    "rejects %s",
    (input) => {
      expect(parseCountable(input)).toBeNull();
    },
  );
});

describe("formatCountFrame", () => {
  it("round-trips every parseable value at progress 1", () => {
    for (const input of [
      "1,834.56",
      "12",
      "12,345",
      "62.5%",
      "+2.35 wins",
      "-1.07 wins",
      "4.5",
      "0",
    ]) {
      expect(formatCountFrame(parse(input), 1)).toBe(input);
    }
  });

  it("formats the zero frame", () => {
    expect(formatCountFrame(parse("1,834.56"), 0)).toBe("0.00");
    expect(formatCountFrame(parse("+2.35 wins"), 0)).toBe("+0.00 wins");
  });

  it("formats mid-count frames", () => {
    expect(formatCountFrame(parse("1,834.56"), 0.5)).toBe("917.28");
    // Whole numbers round down while counting so they never show the
    // final value early.
    expect(formatCountFrame(parse("12,345"), 0.5)).toBe("6,172");
  });
});

describe("easeOutCubic", () => {
  it("hits the expected points", () => {
    expect(easeOutCubic(0)).toBe(0);
    expect(easeOutCubic(1)).toBe(1);
    expect(easeOutCubic(0.5)).toBe(0.875);
  });
});
