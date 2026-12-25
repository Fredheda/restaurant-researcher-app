// Every locator lives here; specs call these helpers (ESLint rejects
// `.locator()` in spec files). Built on roles, labels and the data-testid
// attributes the app already has.
import type { Locator, Page } from "@playwright/test";

export const chatInput = (page: Page) => page.getByPlaceholder("Ask about a place…");
export const sendButton = (page: Page) => page.getByRole("button", { name: "Send" });
export const inspector = (page: Page) => page.locator("cpk-web-inspector");
export const searchInput = (page: Page) => page.getByLabel("Search places");
export const searchButton = (page: Page, name: "Search" | "Searching…") =>
  page.getByRole("button", { name, exact: true });
export const clearSearchButton = (page: Page) => page.getByRole("button", { name: "Clear search" });
export const searchPrompt = (page: Page) => page.getByText("Search for a place above.");
// Next.js adds its own role="alert" route announcer to every page, so a bare
// getByRole("alert") would match two elements.
export const searchError = (page: Page) => page.getByTestId("search-error");
export const chatMessages = (page: Page) => page.getByTestId("chat-messages");
export const chatSheet = (page: Page) => page.getByTestId("chat-sheet");
export const chatHandle = (page: Page) => page.getByTestId("chat-handle");
export const chatChips = (page: Page) => page.getByRole("button", { name: /^Ask: / });
export const card = (page: Page, id: string) => page.getByTestId(`card-${id}`);
export const cardOpenButton = (page: Page, id: string) =>
  card(page, id).getByRole("button").first();
export const cardLink = (page: Page, id: string, name: string) =>
  card(page, id).getByRole("link", { name });
export const selectCheckbox = (page: Page, placeName: string) =>
  page.getByLabel(`Select ${placeName} to compare`);
export const compareButton = (page: Page) =>
  page.getByRole("button", { name: /^Compare \d+ selected$/ });
export const saveButton = (page: Page, placeName: string) =>
  page.getByRole("button", { name: `Save ${placeName} to Want to try` });
export const refreshButton = (page: Page) => page.getByRole("button", { name: "Refresh", exact: true });
export const savedTab = (page: Page, count: number) =>
  page.getByRole("tab", { name: `Want to try (${count})` });
export const anySavedTab = (page: Page) => page.getByRole("tab", { name: /^Want to try/ });
export const savedStatusLine = (page: Page) => page.getByRole("status");
export const openChatButton = (page: Page) => page.getByRole("button", { name: "Open chat" });
export const closeChatButton = (page: Page) => page.getByRole("button", { name: "Close chat" });
export const routeMap = (page: Page) => page.getByRole("img", { name: /^Route from / });
export const beenTab = (page: Page, count: number) =>
  page.getByRole("tab", { name: `Been (${count})` });
export const youLine = (page: Page, id: string) => card(page, id).getByTestId("you-line");
export const rateButton = (page: Page, placeName: string) =>
  page.getByRole("button", { name: new RegExp(`^Rate (a|another) visit to ${placeName}$`) });
export const editVisitButton = (page: Page) => page.getByRole("button", { name: /^Edit visit on/ });
export const deleteVisitButton = (page: Page) =>
  page.getByRole("button", { name: /^Delete visit on/ });
export const deleteQuestion = (page: Page) =>
  page.getByRole("alertdialog", { name: "Delete this visit? This cannot be undone." });
export const confirmDelete = (page: Page) =>
  deleteQuestion(page).getByRole("button", { name: "Delete" });
export const ratingSheet = (page: Page) =>
  page.getByRole("dialog", { name: /^(Rate|Edit your visit to) / });
export const star = (page: Page, group: string, name: string) =>
  page.getByRole("radiogroup", { name: group }).getByRole("radio", { name });
export const dishName = (page: Page) => page.getByLabel("Name of dish 1");
export const visitNote = (page: Page) => page.getByLabel(/^Note/);
export const saveVisitButton = (page: Page) => page.getByRole("button", { name: "Save visit" });
export const detailOverlay = (page: Page) => page.getByTestId("detail-overlay");
export const comparePanel = (page: Page) => page.getByTestId("compare-panel");
export const closeButton = (scope: Locator) => scope.getByRole("button", { name: "Close" });
export const lastChild = (scope: Locator) => scope.locator("> :last-child");

/** True when the element is the topmost thing at its own centre point. */
export function isTopmost(el: Locator): Promise<boolean> {
  return el.evaluate((node) => {
    const r = node.getBoundingClientRect();
    const hit = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2);
    return hit !== null && node.contains(hit);
  });
}
