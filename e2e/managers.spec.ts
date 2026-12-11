import { test, expect, type Page } from "@playwright/test";

async function managerHref(page: Page, name: RegExp): Promise<string> {
  await page.goto("/managers");
  const href = await page.getByRole("link", { name }).first().getAttribute("href");
  expect(href).toMatch(/^\/managers\/[0-9a-f-]{36}$/);
  return href ?? "";
}

function statCard(page: Page, label: string) {
  return page.locator("div.rounded-lg", { has: page.getByText(label, { exact: true }) }).last();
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
