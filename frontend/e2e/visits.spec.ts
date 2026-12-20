import { expect, test } from "@playwright/test";
import {
  beenTab,
  card,
  cardOpenButton,
  closeButton,
  confirmDelete,
  deleteVisitButton,
  detailOverlay,
  dishName,
  editVisitButton,
  rateButton,
  ratingSheet,
  savedTab,
  saveVisitButton,
  star,
  visitNote,
  youLine,
} from "./selectors";

// The fake api keeps visits per user, so this test has a user of its own.
test.use({ extraHTTPHeaders: { "x-ms-client-principal-id": "e2e-visits" } });

test.afterEach(async ({ page }) => {
  const { visits } = await (await page.request.get("/api/visits")).json();
  for (const { id } of visits) await page.request.post("/api/visits/delete", { data: { id } });
  await page.request.post("/api/bookmarks", { data: { placeId: "ramen-one", saved: false } });
});

test("rate a place from Want to try, find it on Been after a reload, edit it, delete it", async ({
  page,
}) => {
  await page.request.post("/api/bookmarks", { data: { placeId: "ramen-one", saved: true } });
  await page.goto("/");
  await expect(beenTab(page, 0)).toBeVisible();
  await rateButton(page, "Ramen One").click();
  await star(page, "Restaurant", "4 stars").click();
  await dishName(page).fill("Tonkotsu");
  await star(page, "Stars for Tonkotsu", "5 stars").click();
  await saveVisitButton(page).click();
  await expect(ratingSheet(page)).toHaveCount(0);
  await expect(page.getByText("Ramen One moved from Want to try to Been.")).toBeVisible();

  await page.reload();
  await expect(savedTab(page, 0)).toBeVisible();
  await beenTab(page, 1).click();
  await expect(youLine(page, "ramen-one")).toContainText("★★★★☆");
  await expect(youLine(page, "ramen-one")).toContainText("1 visit, last");

  await cardOpenButton(page, "ramen-one").click();
  await expect(detailOverlay(page)).toContainText("Tonkotsu");
  await editVisitButton(page).click();
  await star(page, "Restaurant", "2 stars").click();
  await visitNote(page).fill("Too salty");
  await saveVisitButton(page).click();
  await expect(detailOverlay(page)).toContainText("Too salty");

  await deleteVisitButton(page).click();
  await confirmDelete(page).click();
  await expect(detailOverlay(page)).toContainText("No visits yet.");
  await closeButton(detailOverlay(page)).click();
  await expect(beenTab(page, 0)).toBeVisible();
  await expect(card(page, "ramen-one")).toHaveCount(0);
});
