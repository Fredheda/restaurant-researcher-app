import { expect, test } from "@playwright/test";
import { anySavedTab, card, saveButton, savedTab, searchInput } from "./selectors";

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
    await saveButton(page, "Ramen One").click();
    await expect(savedTab(page, 1)).toBeVisible();

    await page.reload();
    await expect(savedTab(page, 1)).toBeVisible();
    await savedTab(page, 1).click();
    await expect(card(page, "ramen-one")).toBeVisible();
    await expect(card(page, "ramen-two")).toHaveCount(0);

    await saveButton(page, "Ramen One").click();
    await expect(savedTab(page, 0)).toBeVisible();
    await expect(card(page, "ramen-one")).toHaveCount(0);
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
