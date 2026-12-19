import { expect, test } from "@playwright/test";
import {
  anySavedTab,
  card,
  cardOpenButton,
  detailOverlay,
  refreshButton,
  saveButton,
  savedStatusLine,
  savedTab,
  searchInput,
} from "./selectors";

// Tests run in parallel against one fake api that keeps each user's saved list,
// so the test that saves has a user of its own.
test.describe("saving", () => {
  test.use({ extraHTTPHeaders: { "x-ms-client-principal-id": "e2e-bookmarks" } });

  test.afterEach(async ({ page }) => {
    await page.request.post("/api/bookmarks", { data: { placeId: "ramen-one", saved: false } });
  });

  test("a saved result is on Want to try after a reload and can be removed from the list", async ({ page }) => {
    await page.goto("/");
    await searchInput(page).fill("ramen");
    await searchInput(page).press("Enter");
    await expect(card(page, "ramen-one")).toBeVisible();
    await expect(card(page, "ramen-one")).toContainText("Google Maps");
    await saveButton(page, "Ramen One").click();
    await expect(savedTab(page, 1)).toBeVisible();

    await page.reload();
    await expect(savedTab(page, 1)).toHaveAttribute("aria-selected", "true");
    await expect(card(page, "ramen-one")).toBeVisible();
    await expect(card(page, "ramen-two")).toHaveCount(0);

    await saveButton(page, "Ramen One").click();
    await expect(savedTab(page, 0)).toBeVisible();
    await expect(card(page, "ramen-one")).toHaveCount(0);
  });
});

test.describe("refreshing", () => {
  test.use({ extraHTTPHeaders: { "x-ms-client-principal-id": "e2e-refresh" } });

  test.afterEach(async ({ page }) => {
    await page.request.post("/api/bookmarks", { data: { placeId: "ramen-two", saved: false } });
  });

  test("Refresh on a saved place shows the new date", async ({ page }) => {
    await page.request.post("/api/bookmarks", { data: { placeId: "ramen-two", saved: true } });
    await page.goto("/");
    await cardOpenButton(page, "ramen-two").click();
    await expect(detailOverlay(page)).toContainText("Updated 5 Jan 2026");
    await refreshButton(page).click();
    await expect(detailOverlay(page)).toContainText("Updated 13 Dec 2026");
  });
});

test.describe("while the database wakes", () => {
  // The fake api answers this user's first load with 503.
  test.use({ extraHTTPHeaders: { "x-ms-client-principal-id": "e2e-waking" } });

  test("the saved places appear without a click", async ({ page }) => {
    await page.request.post("/api/bookmarks", { data: { placeId: "ramen-one", saved: true } });
    await page.goto("/");
    await expect(savedStatusLine(page)).toHaveText("Waking up your saved places…");
    await expect(card(page, "ramen-one")).toBeVisible();
  });
});

test.describe("at 360 px", () => {
  test.use({ viewport: { width: 360, height: 740 } });

  test("the tabs fit the phone width", async ({ page }) => {
    await page.goto("/");
    const tab = (await anySavedTab(page).boundingBox())!;
    expect(tab.x).toBeGreaterThanOrEqual(0);
    expect(tab.x + tab.width).toBeLessThanOrEqual(360);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(360);
  });
});
