import { test, expect } from "@playwright/test";

test.describe("hall of fame drafter records (1280px)", () => {
  test.use({ viewport: { width: 1280, height: 800 } });

  test("the career section shows Best Drafter and Worst Drafter cards", async ({ page }) => {
    await page.goto("/hall-of-fame");
    const career = page.locator("section", { has: page.locator("#career") });
    for (const title of ["Best Drafter", "Worst Drafter"]) {
      const card = career.locator(".record-card", { hasText: title });
      await expect(card).toBeVisible();
      await expect(card).toContainText(/avg of \d+ drafts/);
    }
  });
});

test.describe("hall of fame drafter records (375px)", () => {
  test.use({ viewport: { width: 375, height: 812 } });

  test("drafter top-5 rows show their points without truncation", async ({ page }) => {
    await page.goto("/hall-of-fame");
    const card = page.locator(".record-card", { hasText: "Best Drafter" });
    await card.getByRole("button", { name: /top 5/i }).click();
    const lines = card.locator(".record-top5 li span.truncate");
    expect(await lines.count()).toBeGreaterThan(0);
    const clipped = await lines.evaluateAll((els) => els.filter((e) => e.scrollWidth > e.clientWidth).length);
    expect(clipped).toBe(0);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375);
  });
});
