import { test, expect } from "@playwright/test";

test.describe("weekly recap", () => {
  test("week recap shows the breadcrumb, six awards and one card per matchup", async ({
    page,
  }) => {
    await page.goto("/recap/2026/13");

    const breadcrumb = page.getByRole("navigation", { name: "Breadcrumb" });
    await expect(breadcrumb.getByRole("link", { name: "History" })).toHaveAttribute(
      "href",
      "/history",
    );
    await expect(breadcrumb.getByRole("link", { name: "2026" })).toHaveAttribute(
      "href",
      "/history/2026",
    );

    const matchups = page.getByTestId("recap-matchup");
    await expect(matchups).toHaveCount(5);
    for (const card of await matchups.all()) {
      const records = card.getByTestId("recap-record");
      await expect(records).toHaveCount(2);
      for (const record of await records.all()) {
        await expect(record).toHaveText(/^\d+-\d+(-\d+)?$/);
      }
    }

    await expect(page.getByTestId("recap-award")).toHaveCount(6);
  });

  test("week navigation only links weeks that exist", async ({ page }) => {
    await page.goto("/recap/2024/1");
    await expect(page.getByRole("link", { name: /‹ Week/ })).toHaveCount(0);
    await expect(page.getByText("‹ Prev week")).toHaveCount(1);
    const next2024 = page.getByRole("link", { name: "Week 2 ›" });
    await expect(next2024).toHaveAttribute("href", "/recap/2024/2");

    await page.goto("/recap/2026/13");
    await expect(page.getByRole("link", { name: "‹ Week 12" })).toHaveAttribute(
      "href",
      "/recap/2026/12",
    );
    // Gated on the build data, like draft.spec.ts: the "next" link only
    // exists when week 14 was already all-final when the site was built.
    const res = await page.request.get("/recap/2026/14");
    const next = page.getByRole("link", { name: /Week \d+ ›/ });
    if (res.status() === 200) {
      await expect(next).toHaveCount(1);
      await expect(next).toHaveAttribute("href", "/recap/2026/14");
    } else {
      await expect(next).toHaveCount(0);
    }
  });

  test("the 2023 archive still has no recap", async ({ page }) => {
    const res = await page.goto("/recap/2023/1");
    expect(res?.status()).toBe(404);
  });
});

test.describe("weekly recap at 375px", () => {
  test.use({ viewport: { width: 375, height: 800 } });

  test("fits the phone width, stacks awards two per row and keeps scores inside cards", async ({
    page,
  }) => {
    await page.goto("/recap/2026/13");
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(375);

    const awardYs = await page
      .getByTestId("recap-award")
      .evaluateAll((els) => els.map((el) => el.getBoundingClientRect().y));
    expect(awardYs.length).toBe(6);
    // Two columns: cards 1-2 share a row, card 3 wraps to a new row.
    expect(awardYs[1]).toBe(awardYs[0]);
    expect(awardYs[2]).toBeGreaterThan(awardYs[0]);

    for (const card of await page.getByTestId("recap-matchup").all()) {
      const cardBox = await card.boundingBox();
      expect(cardBox).not.toBeNull();
      if (!cardBox) continue;
      await expect(card.getByTestId("recap-score")).toHaveCount(2);
      for (const score of await card.getByTestId("recap-score").all()) {
        const box = await score.boundingBox();
        expect(box).not.toBeNull();
        if (!box) continue;
        expect(box.x).toBeGreaterThanOrEqual(cardBox.x);
        expect(box.x + box.width).toBeLessThanOrEqual(cardBox.x + cardBox.width + 1);
      }
    }
  });
});

test.describe("weekly recap at 1280px", () => {
  test.use({ viewport: { width: 1280, height: 800 } });

  test("awards sit three to a row", async ({ page }) => {
    await page.goto("/recap/2026/13");
    const awardYs = await page
      .getByTestId("recap-award")
      .evaluateAll((els) => els.map((el) => el.getBoundingClientRect().y));
    expect(awardYs.length).toBe(6);
    expect(new Set(awardYs.slice(0, 3)).size).toBe(1);
    expect(awardYs[3]).toBeGreaterThan(awardYs[0]);
  });
});
