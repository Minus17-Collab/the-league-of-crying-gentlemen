import { test, expect, type Locator, type Page } from "@playwright/test";

/** The value cell of a Career Summary StatCard: the div after the label. */
function statCardValue(page: Page, label: string): Locator {
  return page
    .getByText(label, { exact: true })
    .locator("xpath=..")
    .locator("xpath=./div")
    .nth(1);
}

/** Finds a manager's card on /managers by name and follows its link. */
async function gotoManager(page: Page, name: string) {
  await page.goto("/managers");
  const card = page.locator('a[href^="/managers/"]').filter({ hasText: name }).first();
  const href = await card.getAttribute("href");
  if (href == null) throw new Error(`No manager card link found for ${name}`);
  await page.goto(href);
}

test.describe("managers list (1280px)", () => {
  test.use({ viewport: { width: 1280, height: 800 } });

  test("shows 14 cards, each with a career record linking to a manager page", async ({
    page,
  }) => {
    await page.goto("/managers");
    const cards = page.getByTestId("manager-card");
    await expect(cards).toHaveCount(14);
    for (const card of await cards.all()) {
      await expect(card.getByTestId("manager-record")).toHaveText(/^\d+-\d+(-\d+)?$/);
    }
    const href = await cards.first().getAttribute("href");
    expect(href).toMatch(/^\/managers\/[0-9a-f-]{36}$/);
  });

  test("Jacob Grant's Playoff Wins counts winners-bracket games only", async ({ page }) => {
    await gotoManager(page, "Jacob Grant");
    await expect(statCardValue(page, "Playoff Wins")).toHaveText("0");
  });

  test("Brent Morgan's tied favorite players are both listed", async ({ page }) => {
    await gotoManager(page, "Brent Morgan");
    await expect(page.getByText("Favorite Players", { exact: true })).toBeVisible();
    await expect(statCardValue(page, "Favorite Players")).toContainText(/ & /);
  });
});

test.describe("managers list (375px)", () => {
  test.use({ viewport: { width: 375, height: 812 } });

  test("no horizontal overflow on /managers", async ({ page }) => {
    const res = await page.goto("/managers");
    expect(res?.status()).toBe(200);
    const scrollWidth = await page.evaluate(() => document.documentElement.scrollWidth);
    expect(scrollWidth).toBeLessThanOrEqual(375);
  });
});
