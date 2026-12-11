import { test, expect } from "@playwright/test";

const NAV_LABELS = ["History", "H2H", "Managers", "Draft", "Hall of Fame"];

const MANAGER_DETAIL = "/managers/9c8b9b54-5487-4186-857d-ab2a36e494ad";
const MANAGER_DETAIL_2 = "/managers/04c7f65e-d0e0-483a-a938-dab3a4adb11d";
const MANAGER_DETAIL_3 = "/managers/de927642-a188-46b0-b34d-f1836c7472bf";
const MANAGER_DETAIL_4 = "/managers/9f44fd43-b6d9-4d76-8eb6-477a9b0bd50e";

const ROUTES = [
  "/",
  "/history/2025",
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
});
