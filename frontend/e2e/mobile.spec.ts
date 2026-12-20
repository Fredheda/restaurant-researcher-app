import { expect, test } from "@playwright/test";
import {
  addDishButton,
  beenTab,
  boardTabs,
  card,
  cardOpenButton,
  chatChips,
  chatHandle,
  chatInput,
  chatMessages,
  chatSheet,
  closeButton,
  closeChatButton,
  compareButton,
  comparePanel,
  detailOverlay,
  openChatButton,
  rateButton,
  ratingSheet,
  routeMap,
  searchInput,
  selectCheckbox,
  star,
} from "./selectors";

const FOGO = "fogo-de-chao-bishopsgate";
const WIDTH = 360;
const HEIGHT = 740;

test.use({ viewport: { width: WIDTH, height: HEIGHT } });

async function pageScrollsSideways(page: import("@playwright/test").Page) {
  return page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
}

test("phone layout: one column, chat sheet, overlay, route, and compare fit", async ({
  page,
}) => {
  await page.goto("/");
  expect(await pageScrollsSideways(page)).toBe(false);

  await expect(chatInput(page)).toBeHidden();
  await openChatButton(page).click();
  await expect(chatInput(page)).toBeVisible();
  await expect(chatInput(page)).toBeFocused();
  await expect(chatSheet(page)).toHaveAttribute("data-open", "true");
  await expect(chatHandle(page)).toBeAttached();
  await expect(chatMessages(page)).toContainText("What can I do?");
  await expect(chatChips(page)).toHaveCount(3);
  await expect(chatSheet(page)).toContainText("● places · hygiene");
  const chatBox = (await chatSheet(page).boundingBox())!;
  expect(chatBox.x).toBeGreaterThanOrEqual(0);
  expect(chatBox.x + chatBox.width).toBeLessThanOrEqual(WIDTH);
  expect(chatBox.height).toBeLessThanOrEqual(HEIGHT * 0.66);
  for (const name of ["Fogo de Chão", "Sabor"]) {
    await chatInput(page).fill(name);
    await chatInput(page).press("Enter");
    await expect(chatMessages(page)).toContainText(`Added ${name} to the board.`, {
      timeout: 3000,
    });
  }
  await closeChatButton(page).click();
  await expect(chatInput(page)).toBeHidden();
  expect((await card(page, FOGO).boundingBox())!.width).toBeGreaterThan(WIDTH - 40);

  await cardOpenButton(page, FOGO).click();
  const overlay = detailOverlay(page);
  await expect(overlay).toBeVisible();
  const overlayBox = (await overlay.boundingBox())!;
  expect(overlayBox.x).toBeGreaterThanOrEqual(0);
  expect(overlayBox.x + overlayBox.width).toBeLessThanOrEqual(WIDTH);
  expect(overlayBox.height).toBeLessThanOrEqual(HEIGHT);
  await routeMap(page).scrollIntoViewIfNeeded();
  const mapBox = (await routeMap(page).boundingBox())!;
  expect(mapBox.x).toBeGreaterThanOrEqual(0);
  expect(mapBox.x + mapBox.width).toBeLessThanOrEqual(WIDTH);

  await closeButton(detailOverlay(page)).click();

  await selectCheckbox(page, "Sabor").check();
  await selectCheckbox(page, "Fogo de Chão").check();
  await compareButton(page).click();
  const compare = comparePanel(page);
  await expect(compare).toBeVisible();
  const compareBox = (await compare.boundingBox())!;
  expect(compareBox.x + compareBox.width).toBeLessThanOrEqual(WIDTH);
  expect(await pageScrollsSideways(page)).toBe(false);
});

test("phone layout: the three tabs and the rating form fit", async ({ page }) => {
  await page.goto("/");
  await expect(beenTab(page, 0)).toBeVisible();
  await expect(boardTabs(page)).toHaveCount(3);
  for (const tab of await boardTabs(page).all()) {
    const box = (await tab.boundingBox())!;
    expect(box.x + box.width).toBeLessThanOrEqual(WIDTH);
  }

  await searchInput(page).fill("ramen");
  await searchInput(page).press("Enter");
  await rateButton(page, "Ramen One").click();
  const sheet = ratingSheet(page);
  const sheetBox = (await sheet.boundingBox())!;
  expect(sheetBox.x).toBeGreaterThanOrEqual(0);
  expect(sheetBox.x + sheetBox.width).toBeLessThanOrEqual(WIDTH);
  expect(sheetBox.height).toBeLessThanOrEqual(HEIGHT);
  await addDishButton(page).click();
  expect(await sheet.evaluate((el) => el.scrollWidth > el.clientWidth)).toBe(false);
  expect(await pageScrollsSideways(page)).toBe(false);

  const thumb = (await star(page, "Staff friendliness", "5 stars").boundingBox())!;
  expect(thumb.width).toBeGreaterThanOrEqual(36);
  expect(thumb.height).toBeGreaterThanOrEqual(44);
});
