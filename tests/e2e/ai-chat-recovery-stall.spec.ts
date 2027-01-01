import { expect, test, type Page } from "@playwright/test";
import { expectIdlePlayer, mockSpeechRuntime } from "./helpers/chat-audio";
import { chatDetail, chatMessage, mockAuthenticatedChat } from "./helpers/chat";

test.use({ serviceWorkers: "block" });

const question = "Give me a listening exercise.";
const passage = 'Listen.\n```unmumble-v1\n{"audio":{"text":"A small bird flew over a river."}}\n```';

function savedTurn(clientMessageId: string, status: "pending" | "failed" | "complete" = "complete") {
  return chatDetail([
    chatMessage({ id: "question", role: "user", sequence: 1, content: question, status: "complete", clientMessageId }),
    chatMessage({
      id: "saved-answer", role: "assistant", sequence: 2, clientMessageId, status,
      content: status === "complete" ? passage : "",
      errorCode: status === "failed" ? "provider_timeout" : null,
      updatedAt: status === "complete" ? "2026-09-01T10:01:00.000Z" : undefined,
    }),
  ]);
}

const other = { ...chatDetail([]), id: "other", title: "Other practice" };

async function startReply(page: Page, retry = false) {
  const initial = retry ? savedTurn("retry", "failed") : chatDetail([]);
  await mockAuthenticatedChat(page, () => initial);
  await page.route("**/api/ai/chats", route => route.fulfill({ json: {
    generationConfigured: true, chats: [initial, other],
  } }));
  await page.clock.install();
  // Keep the HTTP body open independently of the SDK's final stream event.
  await page.addInitScript((streamId) => {
    const original = window.fetch;
    window.fetch = async (input, init) => {
      if (input !== "/api/ai/chats/chat-1/messages") return original(input, init);
      sessionStorage.turn = JSON.parse(String(init?.body)).clientMessageId;
      sessionStorage.posts = String(Number(sessionStorage.posts || 0) + 1);
      const body = new ReadableStream({
        start(controller) {
          const emit = (chunk: object) => controller.enqueue(new TextEncoder().encode("data: " + JSON.stringify(chunk) + "\n\n"));
          emit({ type: "start", messageId: sessionStorage.posts === "1" ? streamId : "next-answer" });
          emit({ type: "text-start", id: "t" });
          emit({ type: "text-delta", id: "t", delta: "Listen." });
          window.addEventListener("reply-chunk", event => emit((event as CustomEvent).detail));
          init?.signal?.addEventListener("abort", () => controller.error(init.signal?.reason), { once: true });
        },
      });
      return new Response(body, { headers: { "Content-Type": "text/event-stream" } });
    };
  }, retry ? "stream-answer" : "saved-answer");
  await page.goto("/chat?chat=chat-1&view=focus");
  if (retry) {
    await page.getByRole("button", { name: "Retry" }).click();
  } else {
    await page.locator(".ai-chat-composer textarea").fill(question);
    await page.locator(".ai-chat-send").click();
  }
  const stream = page.locator(".ai-chat-message.assistant").last();
  await expect(stream).toContainText("Listen.");
  const id = await page.evaluate(() => sessionStorage.turn);
  const api = { reads: 0, cancels: 0, lists: 0, detail: savedTurn(id) };
  await page.route("**/api/ai/chats/chat-1/messages/*/cancel", route => {
    api.cancels++;
    return route.fulfill({ json: {} });
  });
  await page.route("**/api/ai/chats", route => {
    api.lists++;
    return route.fallback();
  });
  await page.route("**/api/ai/chats/chat-1", route => {
    api.reads++;
    return route.fulfill({ json: { chat: api.detail } });
  });
  const chunk = (event: object) => page.evaluate(detail => {
    window.dispatchEvent(new CustomEvent("reply-chunk", { detail }));
  }, event);
  const stop = page.getByRole("button", { name: "Stop response" });
  async function expectSaved() {
    await expect(page.locator('[data-chat-message-id="saved-answer"]')).toContainText("Listen.");
    await expect(page.getByRole("button", { name: "Download voice model" })).toBeVisible();
    await expect(page.locator(".ai-chat-message.assistant")).toHaveCount(1);
    await expect(stop).toBeHidden();
    expect(api.cancels).toBe(0);
    expect(await page.evaluate(() => sessionStorage.posts)).toBe("1");
  }
  return { api, id, stream, chunk, stop, expectSaved };
}

test("a silent open stream recovers the saved audio reply without a Stop or resend", async ({ page }) => {
  const { api, expectSaved } = await startReply(page);
  await page.clock.fastForward(10_000);
  const draft = page.getByLabel("Your practice request");
  await draft.fill("Keep my next question.");
  await page.clock.fastForward(6_000);
  await expectSaved();
  expect(api.reads).toBe(1);
  expect(api.lists).toBe(0);
  await expect(draft).toHaveValue("Keep my next question.");
});

test("an idle stream automatically prepares the saved audio once on an installed model", async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("audio-model", "ready"));
  await mockSpeechRuntime(page);
  const { api, stop } = await startReply(page);
  await page.clock.fastForward(16_000);
  await expectIdlePlayer(page.getByRole("region", { name: "Listening passage" }), 2);
  await expect(stop).toBeHidden();
  expect(await page.evaluate(() => [sessionStorage.posts, localStorage.getItem("synthesis-count")])).toEqual(["1", "1"]);
  expect(api.reads).toBe(1);
  expect(api.cancels).toBe(0);
});

test("progress needs no probes and a final finish settles without HTTP EOF", async ({ page }) => {
  const { api, chunk, stream, stop, expectSaved } = await startReply(page);
  for (const delta of [" More.", " End."]) {
    await page.clock.fastForward(10_000);
    await chunk({ type: "text-delta", id: "t", delta });
    await expect(stream).toContainText(delta);
  }
  await chunk({ type: "text-end", id: "t" });
  await chunk({ type: "finish-step" });
  await expect(stop).toBeVisible();
  expect(api.reads).toBe(0);
  await chunk({ type: "finish", finishReason: "stop" });
  await expectSaved();
  expect(api.reads).toBe(1);
  expect(api.lists).toBe(1);
});

test("a stalled Retry ignores older terminal, unrelated and pending answers", async ({ page }) => {
  const { api, id, stream, stop, expectSaved } = await startReply(page, true);
  for (const detail of [savedTurn(id, "failed"), savedTurn("other"), savedTurn(id, "pending")]) {
    api.detail = detail;
    const read = page.waitForResponse("**/api/ai/chats/chat-1");
    await page.clock.fastForward(31_000);
    await read;
    await expect(stream).toContainText("Listen.");
    await expect(stop).toBeVisible();
  }
  api.detail = savedTurn(id);
  await page.clock.fastForward(31_000);
  await expectSaved();
  expect(api.reads).toBe(4);
});

test("the final refresh retries just the detail if the list never finishes", async ({ page }) => {
  const { api, chunk, stop, expectSaved } = await startReply(page);
  const held = Promise.withResolvers<void>();
  await page.route("**/api/ai/chats", async route => {
    api.lists++;
    await held.promise;
    await route.abort();
  });
  try {
    await chunk({ type: "text-end", id: "t" });
    await chunk({ type: "finish", finishReason: "stop" });
    await expect(stop).toBeHidden();
    await expect.poll(() => api.lists).toBe(1);
    await page.clock.fastForward(9_000);
    await expectSaved();
    expect(api.reads).toBe(2);
    expect(api.lists).toBe(1);
  } finally { held.resolve(); }
});

test("persistent silence leaves a safe retry and the next draft, without a second recovery", async ({ page }) => {
  const { api, stop } = await startReply(page);
  api.detail = chatDetail([]);
  const draft = page.getByLabel("Your practice request");
  await draft.fill("New draft.");
  for (const delay of [16_000, 310_000]) {
    const read = page.waitForResponse("**/api/ai/chats/chat-1");
    await page.clock.fastForward(delay);
    await read;
  }
  await expect(stop).toBeHidden();
  await expect(page.getByRole("button", { name: "Retry message" })).toBeEnabled();
  await expect(draft).toHaveValue("New draft.");
  await page.clock.fastForward(31_000);
  expect(api.cancels).toBe(0);
  expect(api.reads).toBe(2);
});

// Deliver an obsolete response even after abort, as with a buffered mobile request.
async function holdNextDetail(page: Page) {
  await page.evaluate(() => {
    const original = window.fetch;
    window.fetch = async (input, init) => {
      if (input !== "/api/ai/chats/chat-1") return original(input, init);
      window.fetch = original;
      init?.signal?.addEventListener("abort", () => { sessionStorage.aborted = "yes"; });
      const response = await original(input, { ...init, signal: undefined });
      sessionStorage.held = "yes";
      await new Promise(resolve => window.addEventListener("release", resolve, { once: true }));
      return response;
    };
  });
  return {
    buffered: () => page.waitForFunction(() => sessionStorage.held === "yes"),
    async release() {
      await expect.poll(() => page.evaluate(() => sessionStorage.aborted)).toBe("yes");
      await page.evaluate(() => window.dispatchEvent(new Event("release")));
      await page.clock.fastForward(9_000);
    },
  };
}

for (const next of ["new message", "different chat"]) {
  test("a final refresh cannot replace a " + next, async ({ page, isMobile }) => {
    const { api, chunk, stop } = await startReply(page);
    const held = await holdNextDetail(page);
    await chunk({ type: "finish", finishReason: "stop" });
    await held.buffered();
    await expect(stop).toBeHidden();
    if (next === "new message") {
      await page.getByLabel("Your practice request").fill("My next question.");
      await page.locator(".ai-chat-send").click();
      await expect(stop).toBeVisible();
    } else {
      await page.route("**/api/ai/chats/other", route => route.fulfill({ json: { chat: other } }));
      if (isMobile) await page.locator(".ai-chat-mobile-chats").click();
      await page.locator(".ai-chat-list-item", { hasText: other.title }).click();
      await expect(page.locator(".ai-chat-conversation-title")).toContainText(other.title);
    }
    await held.release();
    await expect(page.getByRole("button", { name: "Download voice model" })).toHaveCount(0);
    expect(api.reads).toBe(1);
    expect(api.cancels).toBe(0);
  });
}

test("a late idle response cannot settle a new Retry with the same client ID", async ({ page }) => {
  const { api, chunk, id, stop } = await startReply(page, true);
  const held = await holdNextDetail(page);
  await page.clock.fastForward(16_000);
  await held.buffered();
  api.detail = savedTurn(id, "failed");
  api.detail.messages[1].updatedAt = "2026-09-01T10:02:00.000Z";
  await chunk({ type: "finish", finishReason: "length" });
  await page.getByRole("button", { name: "Retry", exact: true }).click();
  await expect(stop).toBeVisible();
  expect(await page.evaluate(() => sessionStorage.turn)).toBe(id);
  await held.release();
  await expect(stop).toBeVisible();
  await expect(page.getByRole("button", { name: "Download voice model" })).toHaveCount(0);
  expect(api.reads).toBe(2);
  expect(api.cancels).toBe(0);
});
