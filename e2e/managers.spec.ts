import { test, expect, type Page } from "@playwright/test";

async function managerHref(page: Page, name: RegExp): Promise<string> {
  await page.goto("/managers");
  const href = await page.getByRole("link", { name }).first().getAttribute("href");
  expect(href).toMatch(/^\/managers\/[0-9a-f-]{36}$/);
  return href ?? "";
}

function statCard(page: Page, label: string) {
  return page
    .getByTestId("stat-card")
    .filter({ has: page.getByText(label, { exact: true }) });
}

test.describe("managers list (1280px)", () => {
  test.use({ viewport: { width: 1280, height: 900 } });

  test("shows a card with a career record for every manager", async ({ page }) => {
    await page.goto("/managers");
    const cards = page.getByTestId("manager-card");
    await expect(cards).toHaveCount(14);
    const records = await page.getByTestId("manager-record").allInnerTexts();
    expect(records).toHaveLength(14);
    for (const r of records) expect(r.trim()).toMatch(/^\d+-\d+(-\d+)?$/);
    await expect(cards.first()).toHaveAttribute("href", /^\/managers\/[0-9a-f-]{36}$/);
  });

  test("lays the cards out three across", async ({ page }) => {
    await page.goto("/managers");
    const tops = await page
      .getByTestId("manager-card")
      .evaluateAll((els) => els.slice(0, 3).map((el) => Math.round(el.getBoundingClientRect().top)));
    expect(new Set(tops).size).toBe(1);
  });
});

test.describe("managers list (375px)", () => {
  test.use({ viewport: { width: 375, height: 812 } });

  test("fits a phone screen", async ({ page }) => {
    await page.goto("/managers");
    await expect(page.getByTestId("manager-card").first()).toBeVisible();
    const sw = await page.evaluate(() => document.documentElement.scrollWidth);
    expect(sw).toBeLessThanOrEqual(375);
  });
});

test.describe("manager detail fixes", () => {
  test("playoff wins ignore consolation games (Jacob Grant)", async ({ page }) => {
    await page.goto(await managerHref(page, /jacob\s+grant/i));
    await expect(statCard(page, "Playoff Wins")).toHaveText(/^Playoff Wins\s*0$/);
  });

  test("a tied favorite player shows both players (Brent Morgan)", async ({ page }) => {
    await page.goto(await managerHref(page, /brent\s+morgan/i));
    const card = statCard(page, "Favorite Players");
    await expect(card).toBeVisible();
    await expect(card).toContainText(" & ");
  });
});

test.describe("manager detail (1280px)", () => {
  test.use({ viewport: { width: 1280, height: 900 } });

  test("hero shows the name, four stats and prev/next links", async ({ page }) => {
    const href = await managerHref(page, /brent\s+morgan/i);
    await page.goto(href);
    await expect(page.locator("h1")).toHaveText(/brent\s+morgan/i);
    const stats = page.getByTestId("hero-stat");
    await expect(stats).toHaveCount(4);
    for (const stat of await stats.all()) await expect(stat).toBeVisible();
    for (const testid of ["manager-prev", "manager-next"]) {
      const navHref = await page.getByTestId(testid).getAttribute("href");
      expect(navHref).toMatch(/^\/managers\/[0-9a-f-]{36}$/);
      expect(navHref).not.toBe(href);
    }
  });

  test("a single season shows a sentence, not a chart (Jacob Grant)", async ({ page }) => {
    await page.goto(await managerHref(page, /jacob\s+grant/i));
    const trend = page.getByTestId("season-trend");
    await expect(trend.locator("svg")).toHaveCount(0);
    await expect(trend).toContainText("points (league average");
  });
});

test.describe("manager detail (375px)", () => {
  test.use({ viewport: { width: 375, height: 812 } });

  test("the hero fits a phone screen (Brent Morgan)", async ({ page }) => {
    await page.goto(await managerHref(page, /brent\s+morgan/i));
    await expect(page.locator("h1")).toBeVisible();
    const sw = await page.evaluate(() => document.documentElement.scrollWidth);
    expect(sw).toBeLessThanOrEqual(375);
  });
});
