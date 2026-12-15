import { test, expect, type Page } from "@playwright/test";

test("home page loads", async ({ page }) => {
  await page.goto("/");
  await expect(page).toHaveTitle(/./);
});

/** The off-season page shows "top finishers" instead of the season
 * section. Gating on that marker (not on the season section itself) makes
 * these tests fail, rather than skip, if the season section goes missing
 * while a season is in progress. */
async function offSeason(page: Page): Promise<boolean> {
  return (await page.getByTestId("top-finishers").count()) > 0;
}

test("the page shows exactly one of the season section and top finishers", async ({ page }) => {
  await page.goto("/");
  const season = await page.getByTestId("this-season").count();
  const finishers = await page.getByTestId("top-finishers").count();
  expect(season + finishers).toBe(1);
});

test.describe("this season section", () => {
  // Gated on the build data, like the 2026 lock note in draft.spec.ts:
  // the section only renders while the newest season is unlocked with
  // teams and matchups, so it flips cleanly once the season locks.
  test("shows the featured week, matchup chips and standings card", async ({ page }) => {
    await page.goto("/");
    const section = page.getByTestId("this-season");
    if (await offSeason(page)) {
      test.skip(true, "Off-season page: the newest season is locked or empty");
      return;
    }
    await expect(section).toBeVisible();
    await expect(section).toContainText("2026 season");

    const tagsMissing = (await page.getByTestId("playoff-tags-note").count()) > 0;
    if (!tagsMissing && (await page.getByTestId("standings-row").count()) === 0) {
      // Playoff weeks: Card A holds only winners-bracket games and Card B
      // shows alive/eliminated lists instead of the standings table.
      await expect(page.getByTestId("alive-row").first()).toBeVisible();
      const games = page.getByTestId("week-matchup");
      expect(await games.count()).toBeGreaterThan(0);
      for (const chip of await page.getByTestId("matchup-chip").all()) {
        await expect(chip).toHaveText(/Final|In progress|Upcoming/);
      }
      return;
    }

    await expect(page.getByTestId("week-matchup")).toHaveCount(5);
    for (const chip of await page.getByTestId("matchup-chip").all()) {
      await expect(chip).toHaveText(/Final|In progress|Upcoming/);
    }

    await expect(page.getByTestId("standings-row")).toHaveCount(10);
    if (tagsMissing) {
      // H1b: an untagged playoff week renders like a regular week, but
      // without the dashed playoff-line divider.
      await expect(page.getByTestId("playoff-line")).toHaveCount(0);
      return;
    }
    // The dashed playoff-line divider sits between row 8 and row 9.
    const rowKinds = await page
      .getByTestId("season-side-card")
      .locator("ol > li")
      .evaluateAll((els) => els.map((el) => el.getAttribute("data-testid")));
    expect(rowKinds.indexOf("playoff-line")).toBe(8);
  });

  test("untagged playoff week shows plain games and standings", async ({ page }) => {
    await page.goto("/");
    if ((await page.getByTestId("playoff-tags-note").count()) === 0) {
      test.skip(true, "playoff games are tagged in this build");
      return;
    }
    await expect(page.getByTestId("week-matchup")).toHaveCount(5);
    for (const chip of await page.getByTestId("matchup-chip").all()) {
      await expect(chip).toHaveText(/Final|In progress|Upcoming/);
    }
    await expect(page.getByTestId("standings-row")).toHaveCount(10);
    await expect(page.getByTestId("playoff-line")).toHaveCount(0);
  });
});

test("manager strip lists every active manager and marks the reigning champion", async ({
  page,
}) => {
  await page.goto("/");
  const links = page.locator('[data-testid="manager-strip"] a');
  await expect(links).toHaveCount(10);
  await expect(
    links.filter({ has: page.locator('[aria-label="Reigning champion"]') }),
  ).toHaveCount(1);
  // Owner decision 2026-12-14: the reigning champion comes first in the strip.
  await expect(links.first().locator('[aria-label="Reigning champion"]')).toHaveCount(1);
});

test.describe("home at 375px", () => {
  test.use({ viewport: { width: 375, height: 800 } });

  test("fits the phone width with banners on one row and a short page", async ({ page }) => {
    await page.goto("/");
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(375);
    expect(await page.evaluate(() => document.documentElement.scrollHeight)).toBeLessThanOrEqual(
      3200,
    );

    const bannerYs = await page
      .locator('[data-testid="championship-banners"] a')
      .evaluateAll((els) => els.map((el) => el.getBoundingClientRect().y));
    expect(bannerYs.length).toBe(3);
    expect(new Set(bannerYs).size).toBe(1);

    const section = page.getByTestId("this-season");
    if (await offSeason(page)) {
      test.skip(true, "Off-season page: the newest season is locked or empty");
      return;
    }
    const heroBox = await page.getByTestId("champion-hero").boundingBox();
    const seasonBox = await section.boundingBox();
    expect(heroBox).not.toBeNull();
    expect(seasonBox).not.toBeNull();
    if (!heroBox || !seasonBox) return;
    expect(seasonBox.y).toBeLessThan(1300);
    expect(heroBox.y).toBeLessThan(seasonBox.y);
  });
});

test.describe("home at 1280px", () => {
  test.use({ viewport: { width: 1280, height: 900 } });

  test("this-season cards sit side by side and the champion hero is compact", async ({
    page,
  }) => {
    await page.goto("/");
    if (await offSeason(page)) {
      test.skip(true, "Off-season page: the newest season is locked or empty");
      return;
    }
    const cardA = await page.getByTestId("this-week-card").boundingBox();
    const cardB = await page.getByTestId("season-side-card").boundingBox();
    expect(cardA).not.toBeNull();
    expect(cardB).not.toBeNull();
    if (!cardA || !cardB) return;
    expect(cardA.y).toBe(cardB.y);

    const heroBox = await page.getByTestId("champion-hero").boundingBox();
    expect(heroBox).not.toBeNull();
    if (!heroBox) return;
    expect(heroBox.height).toBeLessThanOrEqual(220);
  });
});
