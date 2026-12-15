import { test, expect, type Page } from "@playwright/test";

/**
 * FX2: playoff bracket connector lines. The lines are plain spans drawn at
 * full size by default, so no-JS and reduced-motion runs see them complete.
 * With motion on, the Reveal wrapper arms scale(0) only while the bracket
 * is below the fold, then each line draws in toward the final.
 */

interface SlotGeo {
  card: { top: number; bottom: number; cy: number } | null;
  ins: { top: number; bottom: number; cy: number }[];
  joins: { top: number; bottom: number; cy: number }[];
}

async function bracketGeometry(page: Page): Promise<SlotGeo[][]> {
  return page.evaluate(() => {
    const box = (el: Element) => {
      const r = el.getBoundingClientRect();
      return { top: r.top, bottom: r.bottom, cy: r.top + r.height / 2 };
    };
    return [...document.querySelectorAll('[data-testid="bracket-round"]')].map(
      (round) =>
        [...round.querySelectorAll(".bracket-slot")].map((slot) => {
          const card = slot.querySelector(".matchup-card");
          return {
            card: card ? box(card) : null,
            ins: [...slot.querySelectorAll(".bracket-line-x.right-full")].map(box),
            joins: [...slot.querySelectorAll(".bracket-line-y")].map(box),
          };
        }),
    );
  });
}

test.describe("FX2 bracket lines (1280px)", () => {
  test.use({ viewport: { width: 1280, height: 900 } });

  test("2025 bracket has 3 rounds, reorders round 1, draws 15 lines", async ({
    page,
  }) => {
    await page.goto("/history/2025", { waitUntil: "networkidle" });
    await expect(page.locator('[data-testid="bracket-round"]')).toHaveCount(3);
    const firstCard = page
      .locator('[data-testid="bracket-round"]')
      .nth(0)
      .locator(".matchup-card")
      .first();
    await expect(firstCard).toContainText("Brent Morgan");
    await expect(firstCard).toContainText("Bryan Morgan");
    await page.locator("#playoffs").scrollIntoViewIfNeeded();
    await page.locator(".bracket").scrollIntoViewIfNeeded();
    await page.waitForTimeout(1800);
    // 4 out + 4 join + 2 in + 2 out + 2 join + 1 in
    await expect(page.locator(".bracket-line:visible")).toHaveCount(15);
  });

  test("in and join lines meet at each child card's centre", async ({
    browser,
  }) => {
    // Reduced motion so the lines sit at their drawn size.
    const context = await browser.newContext({
      reducedMotion: "reduce",
      viewport: { width: 1280, height: 900 },
    });
    const page = await context.newPage();
    try {
      await page.goto("/history/2025", { waitUntil: "networkidle" });
      const geo = await bracketGeometry(page);
      expect(geo.length).toBe(3);
      // Every child card's in line is centred on the card.
      for (const round of geo.slice(1)) {
        for (const slot of round) {
          expect(slot.ins.length).toBe(1);
          if (!slot.card) throw new Error("slot without a matchup card");
          for (const line of slot.ins) {
            expect(Math.abs(line.cy - slot.card.cy)).toBeLessThanOrEqual(2);
          }
        }
      }
      // Each feeder pair's two join lines meet at the child's centre.
      for (let r = 0; r < geo.length - 1; r++) {
        if (geo[r].length !== 2 * geo[r + 1].length) continue;
        for (let k = 0; k < geo[r + 1].length; k++) {
          const top = geo[r][2 * k];
          const bottom = geo[r][2 * k + 1];
          const child = geo[r + 1][k];
          expect(top.joins.length).toBe(1);
          expect(bottom.joins.length).toBe(1);
          if (!child.card) throw new Error("child slot without a matchup card");
          expect(
            Math.abs(top.joins[0].bottom - bottom.joins[0].top),
          ).toBeLessThanOrEqual(2);
          expect(Math.abs(top.joins[0].bottom - child.card.cy)).toBeLessThanOrEqual(2);
          expect(Math.abs(bottom.joins[0].top - child.card.cy)).toBeLessThanOrEqual(2);
        }
      }
    } finally {
      await context.close();
    }
  });

  test("2024 round 1 order follows the semifinal feeders", async ({ page }) => {
    await page.goto("/history/2024", { waitUntil: "networkidle" });
    const pairs = await page
      .locator('[data-testid="bracket-round"]')
      .nth(0)
      .locator(".matchup-card")
      .evaluateAll((cards) =>
        cards.map((card) =>
          [...card.querySelectorAll("a")].map((a) => (a.textContent ?? "").trim()),
        ),
      );
    const expected = [
      ["Bradly", "Trevon"],
      ["Brent", "Lucas"],
      ["Marcus", "Leah"],
      ["Kendall", "Trent"],
    ];
    expect(pairs.length).toBe(expected.length);
    pairs.forEach((names, i) => {
      const want = expected[i];
      expect(names.length).toBe(want.length);
      names.forEach((n, k) => expect(n).toContain(want[k]));
    });
  });

  test("no JS: all 15 lines drawn at full size", async ({ browser }) => {
    const context = await browser.newContext({
      javaScriptEnabled: false,
      viewport: { width: 1280, height: 900 },
    });
    const page = await context.newPage();
    try {
      await page.goto("/history/2025", { waitUntil: "networkidle" });
      await expect(page.locator(".bracket-line:visible")).toHaveCount(15);
      const transforms = await page
        .locator(".bracket-line")
        .evaluateAll((els) => els.map((el) => getComputedStyle(el).transform));
      for (const t of transforms) expect(t).toBe("none");
    } finally {
      await context.close();
    }
  });

  test("lines draw in when the bracket scrolls into view", async ({ page }) => {
    await page.goto("/history/2025", { waitUntil: "networkidle" });
    const bracket = page.locator(".bracket");
    await expect(bracket).toHaveAttribute("data-armed", "");
    const firstOut = page.locator(".bracket-line-x.left-full").first();
    expect(await firstOut.evaluate((el) => getComputedStyle(el).transform)).toBe(
      "matrix(0, 0, 0, 1, 0, 0)",
    );
    await page.locator("#playoffs").scrollIntoViewIfNeeded();
    await bracket.scrollIntoViewIfNeeded();
    await page.waitForTimeout(1800);
    const transforms = await page
      .locator(".bracket-line")
      .evaluateAll((els) => els.map((el) => getComputedStyle(el).transform));
    for (const t of transforms) {
      expect(["none", "matrix(1, 0, 0, 1, 0, 0)"]).toContain(t);
    }
  });

  test("reduced motion: the bracket never arms", async ({ browser }) => {
    const context = await browser.newContext({
      reducedMotion: "reduce",
      viewport: { width: 1280, height: 900 },
    });
    const page = await context.newPage();
    try {
      await page.goto("/history/2025", { waitUntil: "networkidle" });
      await expect(page.locator(".bracket")).toHaveCount(1);
      await page.locator("#playoffs").scrollIntoViewIfNeeded();
      await page.locator(".bracket").scrollIntoViewIfNeeded();
      await page.waitForTimeout(300);
      await expect(page.locator("[data-armed]")).toHaveCount(0);
    } finally {
      await context.close();
    }
  });
});

test.describe("FX2 bracket below lg", () => {
  for (const [w, h] of [
    [375, 812],
    [768, 1024],
  ] as const) {
    test(`no lines at ${w}px and no sideways overflow`, async ({ page }) => {
      await page.setViewportSize({ width: w, height: h });
      await page.goto("/history/2025", { waitUntil: "networkidle" });
      const lines = page.locator(".bracket-line");
      const count = await lines.count();
      expect(count).toBeGreaterThan(0);
      for (let i = 0; i < count; i++) {
        await expect(lines.nth(i)).toBeHidden();
      }
      const sw = await page.evaluate(() => document.documentElement.scrollWidth);
      expect(sw).toBeLessThanOrEqual(w);
    });
  }
});
