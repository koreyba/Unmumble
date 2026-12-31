import { expect, test, type Page } from "@playwright/test";
import { chatDetail, chatMessage, mockAuthenticatedChat } from "./helpers/chat";

test.use({ serviceWorkers: "block" });

test("New Chat cannot interrupt the initial conversation load", async ({ page, isMobile }) => {
  const first = chatDetail([]);
  const created = { ...first, id: "created", title: "Another conversation" };
  await mockAuthenticatedChat(page, () => first);
  const held = Promise.withResolvers<void>();
  await page.route("**/api/ai/chats", async route => {
    if (route.request().method() === "POST") return route.fulfill({ json: { chat: created } });
    await held.promise;
    await route.fulfill({ json: { generationConfigured: true, chats: [first] } });
  });
  await page.goto("/chat?chat=chat-1");
  const create = page.locator(".ai-chat-new");
  try {
    await expect(page.locator(".ai-chat-conversation-loading")).toBeAttached();
    await expect(create).toBeDisabled({ timeout: 1500 });
  } finally {
    held.resolve();
  }
  await expect(page.getByLabel("Your practice request")).toBeEditable();
  if (isMobile) await page.locator(".ai-chat-mobile-chats").click();
  await create.click();
  await expect(page).toHaveURL(/chat=created/);
  await expect(page.getByLabel("Your practice request")).toBeEditable();
});

test("typing a draft does not reformat the entire sidebar", async ({ page }) => {
  const count = 40;
  const detail = chatDetail([]);
  await mockAuthenticatedChat(page, () => detail);
  await page.route("**/api/ai/chats", route => route.fulfill({ json: {
    generationConfigured: true,
    chats: Array.from({ length: count }, (_, n) => ({
      ...detail, id: "chat-" + (n + 1), updatedAt: "2001-02-03T04:05:06.000Z",
    })),
  } }));
  await page.addInitScript(() => {
    const original = Date.prototype.toLocaleDateString;
    Date.prototype.toLocaleDateString = function (...args: Parameters<typeof original>) {
      if (this.getTime() === Date.UTC(2001, 1, 3, 4, 5, 6)) performance.mark("format-sidebar-date");
      return original.apply(this, args);
    };
  });
  await page.goto("/chat?chat=chat-1");
  const field = page.getByLabel("Your practice request");
  await expect(field).toBeEditable();
  await expect(page.locator(".ai-chat-list-item")).toHaveCount(count);
  const calls = () => page.evaluate(() => performance.getEntriesByName("format-sidebar-date").length);
  const initial = await calls();
  await field.pressSequentially("sample");
  await expect(field).toHaveValue("sample");
  const extra = await calls() - initial;
  expect({ initial, extra }).toEqual({ initial: count, extra: 0 });
});

// A response already handed to the browser can arrive after abort.
async function holdDetail(page: Page, suffix: string) {
  await page.evaluate(suffix => {
    const original = window.fetch;
    let hold = true;
    window.fetch = async (input, init) => {
      if (hold && String(input).endsWith(suffix)) {
        hold = false;
        const response = await original(input, { ...init, signal: undefined });
        await new Promise(resolve => window.addEventListener("release-detail", resolve, { once: true }));
        return response;
      }
      return original(input, init);
    };
  }, suffix);
  return {
    buffered: page.waitForResponse("**/api/ai/chats" + suffix),
    release: () => page.evaluate(async () => {
      window.dispatchEvent(new Event("release-detail"));
      await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    }),
  };
}

test("reopening a chat keeps its own draft and the latest navigation wins", async ({ page, isMobile }) => {
  const first = chatDetail([]);
  const second = { ...first, id: "other", title: "Second" };
  const last = { ...first, id: "last", title: "Last" };
  await mockAuthenticatedChat(page, () => first);
  await page.route("**/api/ai/chats", route => route.fulfill({ json: {
    generationConfigured: true, chats: [first, second, last],
  } }));
  await page.route("**/api/ai/chats/other", route => route.fulfill({ json: { chat: second } }));
  await page.route("**/api/ai/chats/last", route => route.fulfill({ json: { chat: last } }));
  await page.goto("/chat?chat=chat-1");
  const field = page.getByLabel("Your practice request");
  await field.fill("keep me");
  if (isMobile) await page.locator(".ai-chat-mobile-chats").click();
  const open = (title: string) => page.locator(".ai-chat-list-item", { hasText: title }).click();
  const held = await holdDetail(page, "/other");
  await open(second.title);
  await held.buffered;
  await open(last.title);
  await expect(page.locator(".ai-chat-conversation-title h2")).toHaveText(last.title);
  await held.release();
  await expect(field).toHaveValue("");
  await field.fill("other draft");
  await expect(page).toHaveURL(/chat=last/);
  if (isMobile) await page.locator(".ai-chat-mobile-chats").click();
  await open(first.title);
  await expect(field).toHaveValue("keep me");
  if (isMobile) await page.locator(".ai-chat-mobile-chats").click();
  await open(last.title);
  await expect(field).toHaveValue("other draft");
  await page.goBack();
  await expect(page.locator(".ai-chat-conversation-title h2")).toHaveText(first.title);
});

test("a late recovery read cannot undo a confirmed Stop", async ({ page }) => {
  let detail = chatDetail([]);
  await mockAuthenticatedChat(page, () => detail);
  let attempts = 0;
  let cancels = 0;
  let id = "";
  await page.route("**/api/ai/chats/chat-1/messages", route => {
    attempts++;
    id = route.request().postDataJSON().clientMessageId;
    detail = chatDetail([
      chatMessage({ id: "question", clientMessageId: id, sequence: 1, role: "user", status: "complete", content: "Try it" }),
      chatMessage({ id: "answer", clientMessageId: id, sequence: 2, role: "assistant", status: "pending", content: "" }),
    ]);
    return route.abort("connectionfailed");
  });
  await page.route("**/api/ai/chats/chat-1/messages/*/cancel", route => {
    cancels++;
    expect(route.request().url()).toContain("/messages/" + id + "/cancel");
    detail = chatDetail([detail.messages[0], {
      ...detail.messages[1], status: "failed", errorCode: "generation_cancelled",
    }]);
    return route.fulfill({ json: { cancelled: true } });
  });
  await page.goto("/chat?chat=chat-1");
  const field = page.getByLabel("Your practice request");
  await field.fill("Try it");
  const held = await holdDetail(page, "/chat-1");
  await page.getByRole("button", { name: "Send message" }).click();
  await held.buffered;
  await page.getByRole("button", { name: "Stop response" }).click();
  const retry = page.getByRole("button", { name: "Retry" });
  await expect(retry).toBeEnabled();
  await held.release();
  await expect(retry).toBeEnabled();
  await expect(page.getByText(/Checking the saved response/)).toHaveCount(0);
  expect({ attempts, cancels }).toEqual({ attempts: 1, cancels: 1 });
});
