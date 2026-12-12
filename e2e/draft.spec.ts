import { test, expect } from "@playwright/test";

test.describe("draft highlights (1280px)", () => {
  test.use({ viewport: { width: 1280, height: 800 } });

  test("2025 shows steal, bust, report cards and undrafted gems", async ({ page }) => {
    await page.goto("/draft");
    await page.getByRole("tab", { name: "2025" }).click();

    await expect(page.getByTestId("steal-card")).toBeVisible();
    await expect(page.getByTestId("bust-card")).toBeVisible();
    expect(await page.getByTestId("report-card").count()).toBeGreaterThanOrEqual(8);
    await expect(page.getByTestId("gem-qb")).toHaveCount(3);
    await expect(page.getByTestId("gem-flex")).toHaveCount(5);
    await expect(page.getByTestId("report-card").first()).toContainText("Best drafter 2025");
  });

  test("the newest season (2026) shows the locked-season message and gems", async ({ page }) => {
    await page.goto("/draft");
    await expect(page.getByText("arrive when the season locks")).toBeVisible();
    await expect(page.getByTestId("gem-qb").first()).toBeVisible();
  });
});

test.describe("draft highlights (375px)", () => {
  test.use({ viewport: { width: 375, height: 812 } });

  test("no horizontal overflow on the default and 2025 tabs", async ({ page }) => {
    await page.goto("/draft");
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375);

    await page.getByRole("tab", { name: "2025" }).click();
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375);
  });
});
