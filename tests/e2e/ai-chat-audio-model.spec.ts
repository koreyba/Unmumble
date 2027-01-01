import { expect, test, type Page } from "@playwright/test";
import { chatDetail, chatMessage, mockAuthenticatedChat } from "./helpers/chat";

test.use({ serviceWorkers: "block" });

async function replyBeforeModelCheck(page: Page) {
  const passage = (clientMessageId: string, id: string, sequence: number) => chatMessage({
    clientMessageId, id, sequence, role: "assistant", status: "complete",
    content: id + "\n\n```unmumble-v1\n" + JSON.stringify({ audio: { text: "A story.", voice: "af_heart", speed: 1 } }) + "\n```",
  });
  const messages = [passage("previous", "Older passage", 1)];
  await mockAuthenticatedChat(page, () => chatDetail(messages));
  await page.route("**/lib/kokoro/index.ts*", route => route.fulfill({ contentType: "application/javascript", body: `
    const ready = { supported: true, ready: true, loaded: 100, total: 100, native: false, downloading: false };
    export function demoUrl() { return ""; }
    export async function getModelState() {
      sessionStorage.checks = String(Number(sessionStorage.checks || 0) + 1);
      if (!sessionStorage.model) await new Promise(resolve => addEventListener("checked", resolve, { once: true }));
      if (sessionStorage.model === "failed") throw Error("unavailable");
      if (sessionStorage.model === "missing") return { ...ready, ready: false, loaded: 0 };
      return ready;
    }
    export async function downloadModel({ onProgress }) {
      sessionStorage.removeItem("model");
      onProgress(ready);
    }
    export function synthesize({ signal }) {
      sessionStorage.starts = String(Number(sessionStorage.starts || 0) + 1);
      return new Promise((_, reject) => signal.addEventListener("abort", () => reject(signal.reason)));
    }
  ` }));
  await page.route("**/api/ai/chats/*/messages", route => {
    const { clientMessageId, content, supportsChatAudio } = route.request().postDataJSON();
    expect(supportsChatAudio).toBeUndefined();
    // The provider may still return a valid attachment without the audio prompt.
    const answer = passage(clientMessageId, "Newly saved passage", 3);
    messages.push(chatMessage({ clientMessageId, content, id: "question", sequence: 2, role: "user", status: "complete" }), answer);
    const chunks = [{ type: "start", messageId: answer.id }, { type: "finish", finishReason: "stop" }];
    return route.fulfill({ contentType: "text/event-stream",
      body: chunks.map(chunk => "data: " + JSON.stringify(chunk) + "\n\n").join("") + "data: [DONE]\n\n" });
  });
  await page.goto("/chat?chat=chat-1&view=focus");
  await page.getByLabel("Your practice request").fill("Read me a short story.");
  await page.locator(".ai-chat-send").click();
  await expect(page.getByText("Newly saved passage", { exact: true })).toBeVisible();
  return {
    checked: (state: string) => page.evaluate(value => {
      sessionStorage.model = value;
      window.dispatchEvent(new Event("checked"));
    }, state),
    starts: () => page.evaluate(() => Number(sessionStorage.starts || 0)),
    refresh: async () => {
      const before = await page.evaluate(() => {
        window.dispatchEvent(new Event("focus"));
        return Number(sessionStorage.checks);
      });
      await expect.poll(() => page.evaluate(() => Number(sessionStorage.checks))).toBeGreaterThan(before);
    },
    cards: page.getByRole("region", { name: "Listening passage" }),
  };
}

test("the first model result can start only the fresh passage", async ({ page }) => {
  const { checked, starts, cards, refresh } = await replyBeforeModelCheck(page);
  await checked("ready");
  await expect(cards.first().getByRole("button", { name: "Create audio" })).toBeVisible();
  await cards.last().getByRole("button", { name: "Cancel" }).click({ timeout: 3000 });
  await refresh();
  await expect(cards.getByRole("button", { name: "Create audio" })).toHaveCount(2);
  expect(await starts()).toBe(1);
});

test("a failed first check does not defer a fresh start until Retry", async ({ page }) => {
  const { checked, starts, cards } = await replyBeforeModelCheck(page);
  await checked("failed");
  const retry = cards.last().getByRole("button", { name: "Retry" });
  await expect(retry).toBeVisible();
  await checked("ready");
  await retry.click();
  await expect(cards.getByRole("button", { name: "Create audio" })).toHaveCount(2);
  expect(await starts()).toBe(0);
});

test("only the chosen install starts creation and a later check respects cancellation", async ({ page }) => {
  const { checked, starts, cards, refresh } = await replyBeforeModelCheck(page);
  await checked("missing");
  await page.getByRole("button", { name: "Download voice model" }).first().click();
  await cards.first().getByRole("button", { name: "Cancel" }).click({ timeout: 3000 });
  await expect(cards.getByRole("button", { name: "Create audio" })).toHaveCount(2);
  await checked("ready");
  await refresh();
  await expect(cards.getByRole("button", { name: "Create audio" })).toHaveCount(2);
  expect(await starts()).toBe(1);
});
