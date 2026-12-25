import { expect, test, type Page } from "@playwright/test";
import {
  chatInput,
  chatMessages,
  inspector,
  openChatButton,
  sendButton,
} from "./selectors";

const ERROR_LINE =
  "The assistant is unavailable. If this keeps happening your session may have expired: reload the page.";

async function ask(page: Page, text: string) {
  await chatInput(page).fill(text);
  await sendButton(page).click();
}

for (const width of [1280, 360]) {
  test.describe(`at ${width} px`, () => {
    test.use({ viewport: { width, height: 740 } });

    test("a chat turn shows the agent's answer and stays on the app's own origin", async ({
      page,
      baseURL,
    }) => {
      const elsewhere: string[] = [];
      page.on("request", (request) => {
        const url = new URL(request.url());
        if (url.protocol.startsWith("http") && url.origin !== baseURL) elsewhere.push(request.url());
      });

      await page.goto("/");
      if (width < 768) await openChatButton(page).click();
      await ask(page, "ramen near Soho");
      await expect(chatMessages(page)).toContainText("You asked: ramen near Soho");
      await expect(inspector(page)).toHaveCount(0);
      expect(elsewhere).toEqual([]);
    });
  });
}

test("a failed turn shows the fixed line, and the next turn works", async ({ page }) => {
  await page.goto("/");
  await ask(page, "please fail");
  await expect(chatMessages(page)).toContainText(ERROR_LINE);
  await expect(chatMessages(page)).not.toContainText("boom");
  await ask(page, "ramen");
  await expect(chatMessages(page)).toContainText("You asked: ramen");
  await expect(chatMessages(page)).not.toContainText(ERROR_LINE);
});
