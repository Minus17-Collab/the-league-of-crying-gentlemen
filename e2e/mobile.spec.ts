import { test, expect } from "@playwright/test";

const NAV_LABELS = ["History", "H2H", "Managers", "Hall of Fame", "Draft"];

const MANAGER_DETAIL = "/managers/9c8b9b54-5487-4186-857d-ab2a36e494ad";
const MANAGER_DETAIL_2 = "/managers/04c7f65e-d0e0-483a-a938-dab3a4adb11d";
const MANAGER_DETAIL_3 = "/managers/de927642-a188-46b0-b34d-f1836c7472bf";
const MANAGER_DETAIL_4 = "/managers/9f44fd43-b6d9-4d76-8eb6-477a9b0bd50e";

const ROUTES = [
  "/",
  "/history/2025",
  "/history/2023",
  "/h2h",
  "/managers",
  MANAGER_DETAIL,
  MANAGER_DETAIL_2,
  MANAGER_DETAIL_3,
  MANAGER_DETAIL_4,
  "/draft",
  "/hall-of-fame",
];

test.describe("mobile (375px)", () => {
  test.use({ viewport: { width: 375, height: 812 } });

  for (const route of ROUTES) {
    test(`no horizontal overflow on ${route}`, async ({ page }) => {
      const res = await page.goto(route);
      expect(res?.status()).toBe(200);
      if (route.startsWith("/managers/")) {
        await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
      }
      const { scrollWidth, innerWidth } = await page.evaluate(() => ({
        scrollWidth: document.documentElement.scrollWidth,
        innerWidth: window.innerWidth,
      }));
      expect(scrollWidth).toBeLessThanOrEqual(innerWidth);
    });
  }

  test("menu opens, navigates, and closes", async ({ page }) => {
    await page.goto("/");
    const menuButton = page.getByRole("button", { name: "Menu" });
    await expect(menuButton).toBeVisible();
    await expect(menuButton).toHaveAttribute("aria-expanded", "false");

    await menuButton.click();
    await expect(menuButton).toHaveAttribute("aria-expanded", "true");

    const panel = page.locator("#mobile-nav-panel");
    for (const label of NAV_LABELS) {
      await expect(panel.getByRole("link", { name: label })).toBeVisible();
    }

    await panel.getByRole("link", { name: "H2H" }).click();
    await expect(page).toHaveURL(/\/h2h$/);
    await expect(menuButton).toHaveAttribute("aria-expanded", "false");
    await expect(panel).toBeHidden();
  });

  test("menu lists links in the agreed order", async ({ page }) => {
    await page.goto("/");
    const menuButton = page.getByRole("button", { name: "Menu" });
    await menuButton.click();
    await expect(menuButton).toHaveAttribute("aria-expanded", "true");

    const texts = (
      await page
        .locator("#mobile-nav-panel")
        .getByRole("link")
        .allInnerTexts()
    ).map((text) => text.trim());
    expect(texts).toEqual(NAV_LABELS);
  });

  test("menu does not reopen after leaving and coming back", async ({ page }) => {
    await page.goto("/");
    const menuButton = page.getByRole("button", { name: "Menu" });
    await menuButton.click();
    await expect(menuButton).toHaveAttribute("aria-expanded", "true");

    const panel = page.locator("#mobile-nav-panel");
    await page.locator("main").getByRole("link", { name: "All managers" }).click();
    await expect(page).toHaveURL(/\/managers$/);

    await page.goBack();
    await expect(page).toHaveURL(/\/$/);
    await expect(menuButton).toHaveAttribute("aria-expanded", "false");
    await expect(panel).toBeHidden();
  });

  test("menu closes on Escape and returns focus to the button", async ({ page }) => {
    await page.goto("/");
    const menuButton = page.getByRole("button", { name: "Menu" });
    await menuButton.click();
    await expect(menuButton).toHaveAttribute("aria-expanded", "true");

    const panel = page.locator("#mobile-nav-panel");
    await page.keyboard.press("Tab");
    await expect(panel.getByRole("link", { name: "History" })).toBeFocused();

    await page.keyboard.press("Escape");
    await expect(menuButton).toHaveAttribute("aria-expanded", "false");
    await expect(panel).toBeHidden();
    await expect(menuButton).toBeFocused();
  });

  test("no horizontal overflow with the menu open", async ({ page }) => {
    await page.goto("/");
    await page.getByRole("button", { name: "Menu" }).click();
    await expect(page.locator("#mobile-nav-panel")).toBeVisible();
    const { scrollWidth, innerWidth } = await page.evaluate(() => ({
      scrollWidth: document.documentElement.scrollWidth,
      innerWidth: window.innerWidth,
    }));
    expect(scrollWidth).toBeLessThanOrEqual(innerWidth);
  });

  test("standings scroll box shows a right-edge fade until scrolled to the end", async ({ page }) => {
    await page.goto("/history/2025");
    const box = page.getByTestId("scroll-table");
    const fade = page.getByTestId("scroll-fade-right");

    await expect(fade).toBeVisible();

    await box.evaluate((el) => {
      el.scrollLeft = el.scrollWidth;
      el.dispatchEvent(new Event("scroll"));
    });
    await expect(fade).toBeHidden();
  });

  test("standings team column stays pinned while scrolled right", async ({ page }) => {
    await page.goto("/history/2025");
    const box = page.getByTestId("scroll-table");
    const { cellLeft, boxLeft } = await box.evaluate((el) => {
      el.scrollLeft = el.scrollWidth - el.clientWidth;
      const cell = el.querySelector("tbody > tr:first-child > :nth-child(2)");
      return {
        cellLeft: cell ? cell.getBoundingClientRect().left : Number.NaN,
        boxLeft: el.getBoundingClientRect().left,
      };
    });
    expect(cellLeft).toBeGreaterThanOrEqual(boxLeft - 1);
  });

  test("draft pick tables show a scroll fade on the right edge", async ({ page }) => {
    await page.goto("/draft");
    await expect(page.getByTestId("scroll-table").first()).toBeVisible();
    await expect(page.getByTestId("scroll-fade-right").first()).toBeVisible();
  });

  const TAP_TARGET_ROUTES = [
    "/",
    "/history/2025",
    "/draft",
    "/hall-of-fame",
    "/h2h",
    MANAGER_DETAIL,
    "/records/2025",
  ];

  for (const route of TAP_TARGET_ROUTES) {
    test(`tap targets are at least 40px tall on ${route}`, async ({ page }) => {
      const res = await page.goto(route);
      expect(res?.status()).toBe(200);
      const tooSmall = await page.evaluate(() =>
        Array.from(document.querySelectorAll("a, button, select, summary"))
          .filter((el) => {
            const rect = el.getBoundingClientRect();
            return (
              rect.width > 0 &&
              rect.height > 0 &&
              getComputedStyle(el).visibility !== "hidden" &&
              !el.closest("p, td, th") &&
              !el.matches('a[href="#main"]') &&
              !el.closest("[data-tap-exempt]")
            );
          })
          .filter((el) => el.getBoundingClientRect().height < 40)
          .map(
            (el) =>
              `<${el.tagName.toLowerCase()}> '${(el.textContent ?? "").trim()}' ${el.getBoundingClientRect().height}px`,
          ),
      );
      expect(tooSmall).toEqual([]);
    });
  }

  test("face-off selects are wide enough for their option text", async ({ page }) => {
    await page.goto("/h2h");
    await page.evaluate(() => document.fonts.ready);
    for (const id of ["h2h-a", "h2h-b"]) {
      const fits = await page.locator(`#${id}`).evaluate((el) => {
        if (!(el instanceof HTMLSelectElement)) return false;
        if (el.options.length === 0) return false;
        const style = getComputedStyle(el);
        const canvas = document.createElement("canvas");
        const ctx = canvas.getContext("2d");
        if (!ctx) return false;
        ctx.font = `${style.fontStyle} ${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
        const widest = Math.max(...Array.from(el.options).map((o) => ctx.measureText(o.text).width));
        return widest + 32 <= el.clientWidth;
      });
      expect(fits).toBe(true);
    }
  });
});

test.describe("desktop (1280px)", () => {
  test.use({ viewport: { width: 1280, height: 800 } });

  test("header shows all nav links and no menu button", async ({ page }) => {
    await page.goto("/");
    const btn = page.getByRole("button", { name: "Menu", includeHidden: true });
    await expect(btn).toHaveCount(1);
    await expect(btn).toBeHidden();
    const nav = page.getByRole("navigation", { name: "Main" });
    for (const label of NAV_LABELS) {
      await expect(nav.getByRole("link", { name: label })).toBeVisible();
    }
  });

  test("header nav links are in the agreed order", async ({ page }) => {
    await page.goto("/");
    const texts = (
      await page
        .locator('header nav[aria-label="Main"]')
        .getByRole("link")
        .allInnerTexts()
    ).map((text) => text.trim());
    expect(texts).toEqual(NAV_LABELS);
  });

  test("standings table shows no scroll fade when it fits", async ({ page }) => {
    await page.goto("/history/2025");
    await expect(page.getByTestId("scroll-fade-right")).toBeHidden();
  });
});
