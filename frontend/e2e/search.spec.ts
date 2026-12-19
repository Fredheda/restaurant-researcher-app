import { expect, test } from "@playwright/test";
import {
  card,
  cardLink,
  clearSearchButton,
  closeButton,
  detailOverlay,
  searchButton,
  searchError,
  searchInput,
  searchPrompt,
  selectCheckbox,
} from "./selectors";

// The browser tests send the sign-in header (playwright.config.ts), so this
// also proves the proxy forwards the principal: the fake api answers 401
// without it, which would show as the error text instead of the cards.
test("search shows busy and the api's results; clearing returns to the first view", async ({ page }) => {
  await page.goto("/");
  await expect(searchPrompt(page)).toBeVisible();
  await searchInput(page).fill("slow ramen");
  await searchInput(page).press("Enter");
  await expect(searchButton(page, "Searching…")).toBeDisabled();
  await expect(card(page, "ramen-one")).toBeVisible();
  await expect(card(page, "ramen-two")).toBeVisible();
  await expect(searchButton(page, "Search")).toBeEnabled();

  await clearSearchButton(page).click();
  await expect(card(page, "ramen-one")).toHaveCount(0);
  await expect(searchPrompt(page)).toBeVisible();
  await expect(searchInput(page)).toHaveValue("");
  await expect(searchInput(page)).toBeFocused();

  await searchInput(page).fill("ramen");
  await searchInput(page).press("Enter");
  await expect(card(page, "ramen-one")).toBeVisible();
  await searchInput(page).press("Escape");
  await expect(card(page, "ramen-one")).toHaveCount(0);
  await expect(searchPrompt(page)).toBeVisible();
});

test("a failing api shows the error and keeps the board", async ({ page }) => {
  await page.goto("/");
  await searchInput(page).fill("fail");
  await searchInput(page).press("Enter");
  await expect(searchError(page)).toHaveText("Search is unavailable right now. Try again.");
  await expect(searchPrompt(page)).toBeVisible();
});

test("a card opens from its picture, and its own controls stay usable", async ({ page }) => {
  await page.goto("/");
  await searchInput(page).fill("ramen");
  await searchInput(page).press("Enter");
  const box = (await card(page, "ramen-two").boundingBox())!;
  await page.mouse.click(box.x + box.width / 2, box.y + 60);
  await expect(detailOverlay(page)).toBeVisible();
  await closeButton(detailOverlay(page)).click();
  await selectCheckbox(page, "Ramen Two").check();
  await expect(detailOverlay(page)).toHaveCount(0);
  // trial: fails when something covers the link, without leaving the app
  await cardLink(page, "ramen-two", "Ann Author").click({ trial: true });
});

test.describe("at 360 px", () => {
  test.use({ viewport: { width: 360, height: 740 } });

  test("search fits the header and the cards stack in one column", async ({ page }) => {
    await page.goto("/");
    await searchInput(page).fill("ramen");
    await searchInput(page).press("Enter");
    const one = (await card(page, "ramen-one").boundingBox())!;
    const two = (await card(page, "ramen-two").boundingBox())!;
    expect(two.y).toBeGreaterThan(one.y + one.height - 2);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(360);
    const box = (await searchInput(page).boundingBox())!;
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(360);
  });
});
