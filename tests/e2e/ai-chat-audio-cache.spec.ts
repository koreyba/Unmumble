import { expect, test, type Page } from "@playwright/test";
import { chatDetail, chatMessage, mockAuthenticatedChat } from "./helpers/chat";
import { clipCount, mockSpeechRuntime, passagePlayer } from "./helpers/chat-audio";

test.use({ serviceWorkers: "block" });

const current = chatDetail([chatMessage({
  id: "answer", sequence: 1, clientMessageId: "turn", role: "assistant", status: "complete",
  content: 'Listen.\n```unmumble-v1\n{"audio":{"text":"The wind blew.","voice":"af_heart","speed":1}}\n```',
})]);
const next = { ...chatDetail([]), id: "chat-2", title: "Next practice" };

async function open(page: Page) {
  await page.addInitScript(() => {
    localStorage.setItem("audio-model", "ready");
    localStorage.setItem("hold-synthesis", "long");
  });
  await mockSpeechRuntime(page);
  await mockAuthenticatedChat(page, () => current);
  await page.route("**/api/settings/voice", route => route.fulfill({ json: { accountId: "user-1", preference: null } }));
  await page.route("**/api/ai/chats", route => route.fulfill({ json: { generationConfigured: true, chats: [current, next] } }));
  await page.route("**/api/ai/chats/*", route => route.request().method() === "DELETE"
    ? route.fulfill({ json: { deleted: true } }) : route.fallback());
  await page.goto("/chat?chat=chat-1&view=focus");
  await expect(page.getByRole("button", { name: "Create audio" })).toBeVisible();
}

async function start(page: Page) {
  await page.getByRole("button", { name: "Create audio" }).click();
  await expect(page.getByRole("button", { name: "Listen now" })).toBeEnabled();
}

async function remove(page: Page, mobile: boolean, title = current.title) {
  if (mobile) await page.locator(".ai-chat-mobile-chats").click();
  await page.getByRole("button", { name: "Actions for " + title }).click();
  const confirm = page.getByRole("button", { name: "Delete chat" });
  await confirm.click();
  await expect(page.getByText("Delete this chat?")).toBeVisible();
  await confirm.click();
  await expect(confirm).toHaveCount(0);
}

const finish = (page: Page) => page.evaluate(() => window.dispatchEvent(new Event("finish-synthesis")));

test("deleting an open passage drops it before its neighbour responds, even if opening fails", async ({ page, isMobile }) => {
  await open(page);
  await start(page);
  const release = Promise.withResolvers<void>();
  await page.route("**/api/ai/chats/chat-2", async route => {
    await release.promise;
    await route.fulfill({ status: 503, json: { error: "Could not open this chat." } });
  });
  try {
    await remove(page, isMobile);
    await expect(page.locator(".ai-chat-main")).toHaveAttribute("aria-busy", "true");
    await expect(page.locator(".speech-card")).toHaveCount(0);
    expect(new URL(page.url()).searchParams.has("chat")).toBe(false);
    await finish(page);
  } finally { release.resolve(); }
  await expect(page.locator(".ai-chat-workspace-error")).toBeVisible();
  await expect(page.locator(".speech-card")).toHaveCount(0);
  expect(new URL(page.url()).searchParams.has("chat")).toBe(false);
  expect(await clipCount(page)).toBe(0);
});

test("a late result from another tab cannot refill a deleted chat", async ({ page, context, isMobile }) => {
  const other = await context.newPage();
  await open(other);
  await start(other);
  await open(page);
  await page.route("**/api/ai/chats/chat-2", route => route.fulfill({ json: { chat: next } }));
  await remove(page, isMobile);
  await expect(page).toHaveURL(/chat=chat-2/);
  await other.evaluate(() => {
    const transaction = IDBDatabase.prototype.transaction;
    IDBDatabase.prototype.transaction = function (...args) {
      const tx = transaction.apply(this, args);
      if (this.name === "unmumble-chat-audio" && tx.mode === "readwrite") {
        tx.addEventListener("complete", () => { sessionStorage.audioCommitted = "yes"; });
      }
      return tx;
    };
  });
  await finish(other);
  await expect(passagePlayer(other.locator(".speech-card")).play).toBeVisible();
  await other.waitForFunction(() => sessionStorage.audioCommitted);
  expect(await clipCount(page)).toBe(0);
});

test("deleting a different chat keeps the current recording", async ({ page, isMobile }) => {
  await open(page);
  await start(page);
  await remove(page, isMobile, next.title);
  await finish(page);
  await expect.poll(() => clipCount(page)).toBe(1);
  await expect(page).toHaveURL(/chat=chat-1/);
});

function lastPlay(page: Page) {
  return page.evaluate(() => new Promise<number>((resolve, reject) => {
    const open = indexedDB.open("unmumble-chat-audio");
    open.onerror = () => reject(open.error);
    open.onsuccess = () => {
      const read = open.result.transaction("meta").objectStore("meta").getAll();
      open.result.close();
      read.onsuccess = () => resolve(read.result[0]?.played ?? 0);
      read.onerror = () => reject(read.error);
    };
  }));
}

for (const reload of [false, true]) {
  test("each play updates LRU without writing on seek for a " + (reload ? "restored clip" : "new WAV"), async ({ page }) => {
    await open(page);
    await start(page);
    await finish(page);
    await expect.poll(() => clipCount(page)).toBe(1);
    let time = await lastPlay(page);
    if (reload) await page.reload();
    const { play, pause, position, engine } = passagePlayer(page.locator(".speech-card"));
    await expect(play).toBeVisible();
    expect(await lastPlay(page)).toBe(time);
    for (let attempt = 0; attempt < 2; attempt++) {
      await play.click();
      await expect.poll(() => lastPlay(page)).toBeGreaterThan(time);
      time = await lastPlay(page);
      await position.click();
      await expect.poll(() => engine.evaluate((el: HTMLAudioElement) => el.currentTime)).toBeGreaterThan(3);
      await pause.click();
      expect(await lastPlay(page)).toBe(time);
    }
  });
}

test("account deletion warns on audio storage failure but still clears local progress", async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem("unmumble-trainer-v1:user-1", "progress");
    Object.defineProperty(window, "indexedDB", { value: undefined });
  });
  await page.route("**/api/session", route => route.fulfill({ json: { user: { id: "user-1" } } }));
  await page.route("**/api/delete-account", route => route.fulfill({ json: { deleted: true } }));
  await page.goto("/delete-account");
  const main = page.getByRole("main");
  await main.getByRole("button", { name: "Delete my account" }).click();
  await main.getByRole("textbox").fill("DELETE");
  await main.getByRole("button", { name: "Permanently delete account" }).click();
  await expect(main.getByRole("heading", { name: "Account deleted" })).toBeVisible();
  expect(await page.evaluate(() => localStorage.getItem("unmumble-trainer-v1:user-1"))).toBeNull();
  await expect(main.getByRole("alert")).toContainText("remaining local data");
});
