import { test, expect, type Browser, type Page } from "@playwright/test";

/**
 * FX1 motion effects: number counters + foil sheen.
 * Counters must render their final values without JS, sit at zero only
 * while armed below the fold, and land on the exact final text after
 * counting. Foil is a CSS-only sweep keyed off [data-inview].
 */

const ZERO_TEXT = /^[+-]?0(\.0+)?(%| wins)?$/;

async function managerHref(page: Page, name: RegExp): Promise<string> {
  await page.goto("/managers");
  const href = await page.getByRole("link", { name }).first().getAttribute("href");
  expect(href).toMatch(/^\/managers\/[0-9a-f-]{36}$/);
  return href ?? "";
}

/** The [data-countup] texts as the page renders with no JavaScript —
 * the ground truth every animated run must end on. */
async function noJsCountupTexts(browser: Browser, url: string): Promise<string[]> {
  const context = await browser.newContext({
    javaScriptEnabled: false,
    viewport: { width: 1280, height: 900 },
  });
  const page = await context.newPage();
  try {
    await page.goto(url, { waitUntil: "networkidle" });
    return (await page.locator("[data-countup]").allInnerTexts()).map((t) => t.trim());
  } finally {
    await context.close();
  }
}

function animationNames(page: Page): Promise<string[]> {
  return page.evaluate(() =>
    document.getAnimations().map((a) => (a as CSSAnimation).animationName),
  );
}

/** The three counter checks from the FX1 plan, run against one page. */
async function expectCounters(page: Page, browser: Browser, url: string, minCountups: number) {
  // 1. No-JS baseline: the server HTML already shows the real numbers.
  const listA = await noJsCountupTexts(browser, url);
  expect(listA.length).toBeGreaterThanOrEqual(minCountups);
  for (const t of listA) expect(t).not.toBe("0.00");

  await page.goto(url, { waitUntil: "networkidle" });
  const countups = page.locator("[data-countup]");
  const count = await countups.count();

  // 2. Armed: at least one counter below the fold reads as zero while
  // its real value is not zero (a genuine "0" never counts).
  const belowFold = await countups.evaluateAll((els) =>
    els
      .map((el, i) => ({
        i,
        top: el.getBoundingClientRect().top,
        text: (el.textContent ?? "").trim(),
      }))
      .filter((e) => e.top >= window.innerHeight),
  );
  const armedZeros = belowFold.filter(
    (e) => ZERO_TEXT.test(e.text) && !ZERO_TEXT.test(listA[e.i]),
  );
  expect(armedZeros.length).toBeGreaterThan(0);

  // 3. Finish exactly: after scrolling every counter into view, the
  // whole list equals the no-JS list, and every counter that was armed
  // reports data-countup-done.
  const pre = (await countups.allInnerTexts()).map((t) => t.trim());
  for (let i = 0; i < count; i++) {
    await countups.nth(i).scrollIntoViewIfNeeded();
  }
  await page.waitForTimeout(1600);
  const after = (await countups.allInnerTexts()).map((t) => t.trim());
  expect(after).toEqual(listA);
  for (let i = 0; i < count; i++) {
    const wasArmed =
      ZERO_TEXT.test(pre[i]) && !ZERO_TEXT.test(listA[i]) && after[i] !== pre[i];
    if (wasArmed) {
      await expect(countups.nth(i)).toHaveAttribute("data-countup-done", "");
    }
  }
}

test.describe("FX1 counters + foil (1280px)", () => {
  test.use({ viewport: { width: 1280, height: 900 } });

  test("counters on /hall-of-fame count up and land exactly", async ({ page, browser }) => {
    await expectCounters(page, browser, "/hall-of-fame", 20);
  });

  test("counters on a manager page count up and land exactly", async ({ page, browser }) => {
    // At 1280x600 the manager page puts at least one counter below the
    // fold, so the armed check has something real to observe.
    await page.setViewportSize({ width: 1280, height: 600 });
    const href = await managerHref(page, /brent\s+morgan/i);
    await expectCounters(page, browser, href, 4);
  });

  test("reduced motion: no arming, values final, no foil animations", async ({
    browser,
  }) => {
    const context = await browser.newContext({
      reducedMotion: "reduce",
      viewport: { width: 1280, height: 900 },
    });
    const page = await context.newPage();
    try {
      await page.goto("/hall-of-fame", { waitUntil: "networkidle" });
      await expect(page.locator("[data-armed]")).toHaveCount(0);
      const listA = await noJsCountupTexts(browser, "/hall-of-fame");
      const lastCard = page.locator(".record-card").last();
      await lastCard.scrollIntoViewIfNeeded();
      const value = await lastCard.locator("[data-countup]").innerText();
      expect(value.trim()).toBe(listA[listA.length - 1]);
      await page.locator(".champion-card").first().hover();
      const names = await animationNames(page);
      expect(names).not.toContain("foil-sweep-once");
      expect(names).not.toContain("foil-sweep");
    } finally {
      await context.close();
    }
  });

  test("champion cards are foil and sweep once when scrolled into view", async ({
    page,
  }) => {
    // No networkidle: if the grid is already in view at load, the sweep
    // starts at hydration — check fast enough to catch it running.
    await page.goto("/hall-of-fame");
    const cards = page.locator(".champion-card");
    for (const card of await cards.all()) {
      await expect(card).toHaveClass(/foil/);
    }
    await page.locator("#champions").scrollIntoViewIfNeeded();
    const sawSweep = await page
      .waitForFunction(
        () =>
          document
            .getAnimations()
            .some((a) => (a as CSSAnimation).animationName === "foil-sweep-once"),
        undefined,
        { timeout: 600 },
      )
      .then(() => true)
      .catch(() => false);
    expect(sawSweep).toBe(true);
  });

  test("foil on gold accolade badges only, never shame badges", async ({ page }) => {
    await page.goto(await managerHref(page, /brent\s+morgan/i));
    const items = await page.locator(".accolade-badges li").all();
    expect(items.length).toBeGreaterThan(0);
    let gold = 0;
    for (const li of items) {
      const cls = (await li.getAttribute("class")) ?? "";
      if (cls.includes("border-gold-500/40")) {
        gold += 1;
        expect(cls).toContain("foil");
      } else if (cls.includes("border-burgundy-400/40")) {
        expect(cls).not.toContain("foil");
      }
    }
    expect(gold).toBeGreaterThan(0);
  });

  test("champion hero on /history/2025 is foil", async ({ page }) => {
    await page.goto("/history/2025");
    await expect(page.locator("section.champion-hero")).toHaveClass(/foil/);
  });

  test("home championship banners are foil", async ({ page }) => {
    await page.goto("/");
    const banners = page.locator('[data-testid="championship-banners"] a');
    expect(await banners.count()).toBe(3);
    for (const banner of await banners.all()) {
      await expect(banner).toHaveClass(/foil/);
    }
  });
});

test.describe("FX1 no sideways overflow (375px)", () => {
  test.use({ viewport: { width: 375, height: 812 } });

  for (const url of ["/hall-of-fame", "/history/2025"]) {
    test(`${url} fits a phone screen`, async ({ page }) => {
      await page.goto(url);
      const sw = await page.evaluate(() => document.documentElement.scrollWidth);
      expect(sw).toBeLessThanOrEqual(375);
    });
  }

  test("manager page fits a phone screen", async ({ page }) => {
    await page.goto(await managerHref(page, /brent\s+morgan/i));
    const sw = await page.evaluate(() => document.documentElement.scrollWidth);
    expect(sw).toBeLessThanOrEqual(375);
  });
});
