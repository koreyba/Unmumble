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

async function startReply(page: Page, retry = false, audioOnly = false) {
  const initial = retry ? savedTurn("retry", "failed") : chatDetail([]);
  await mockAuthenticatedChat(page, () => initial);
  await page.route("**/api/ai/chats", route => route.fulfill({ json: {
    generationConfigured: true, chats: [initial, other],
  } }));
  await page.clock.install();
  // Keep the HTTP body open independently of the SDK's final stream event.
  await page.addInitScript(({ streamId, delta }) => {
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
          emit({ type: "text-delta", id: "t", delta });
          window.addEventListener("reply-chunk", event => emit((event as CustomEvent).detail));
          window.addEventListener("reply-error", () => controller.error(new TypeError("Stream interrupted")));
          window.addEventListener("reply-eof", () => controller.close());
          init?.signal?.addEventListener("abort", () => controller.error(init.signal?.reason), { once: true });
        },
      });
      return new Response(body, { headers: { "Content-Type": "text/event-stream" } });
    };
  }, { streamId: retry ? "stream-answer" : "saved-answer", delta: audioOnly ? passage.slice("Listen.\n".length) : "Listen." });
  await page.goto("/chat?chat=chat-1&view=focus");
  if (retry) {
    await page.getByRole("button", { name: "Retry" }).click();
  } else {
    await page.locator(".ai-chat-composer textarea").fill(question);
    await page.locator(".ai-chat-send").click();
  }
  const stream = page.locator(".ai-chat-message.assistant").last();
  if (audioOnly) await expect(stream.locator(".chat-activity")).toBeVisible();
  else await expect(stream).toContainText("Listen.");
  const id = await page.evaluate(() => sessionStorage.turn);
  const api = { reads: 0, failReads: 0, cancels: 0, lists: 0, detail: savedTurn(id) };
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
    if (api.reads <= api.failReads) return route.fulfill({ status: 503, json: {} });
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
  const { api, chunk, stop } = await startReply(page);
  const indicator = page.locator(".chat-activity");
  await page.clock.fastForward(10_000);
  await chunk({ type: "data-activity", data: "exercise", transient: true });
  await expect(indicator).toHaveAttribute("data-activity", "exercise");
  await page.clock.fastForward(6_000);
  await expectIdlePlayer(page.getByRole("region", { name: "Listening passage" }), 2);
  await expect(indicator).toHaveCount(0);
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

const checkFailed = "The saved response could not be checked. Try again when the connection is back.";

test("an audio-only finish with unavailable history offers a read-only retry and keeps the draft", async ({ page }) => {
  const { api, chunk, stop } = await startReply(page, false, true);
  api.detail.messages[1].content = passage.slice("Listen.\n".length);
  api.failReads = 3;
  const draft = page.getByLabel("Your practice request");
  await draft.fill("Keep my new draft.");
  await chunk({ type: "text-end", id: "t" });
  await chunk({ type: "finish", finishReason: "stop" });
  const notice = page.getByText(checkFailed, { exact: true });
  const retry = page.getByRole("button", { name: "Retry", exact: true });
  await expect(notice).toBeVisible();
  await expect(stop).toBeHidden();
  await expect(page.locator(".ai-chat-thinking, .chat-activity")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Retry message" })).toHaveCount(0);
  expect(api.reads).toBe(2);
  await retry.click();
  await expect.poll(() => api.reads).toBe(3);
  await expect(retry).toBeEnabled();
  await expect(notice).toHaveCount(1);
  await expect(page.locator(".ai-chat-thinking, .chat-activity")).toHaveCount(0);
  await retry.click();
  await expect(page.getByRole("button", { name: "Download voice model" })).toBeVisible();
  await expect(notice).toHaveCount(0);
  await expect(draft).toHaveValue("Keep my new draft.");
  expect(api).toMatchObject({ reads: 4, lists: 1, cancels: 0 });
  expect(await page.evaluate(() => sessionStorage.posts)).toBe("1");
});

test("manual history checks reject a previous failure with the same message ID", async ({ page }) => {
  const { api, id, chunk, stream, expectSaved } = await startReply(page, true);
  api.detail = savedTurn(id, "failed");
  await chunk({ type: "finish", finishReason: "stop" });
  const notice = page.getByText(checkFailed, { exact: true });
  const retry = page.getByRole("button", { name: "Retry", exact: true });
  await expect(notice).toBeVisible();
  await retry.click();
  await expect.poll(() => api.reads).toBe(3);
  await expect(retry).toBeEnabled();
  await expect(notice).toBeVisible();
  await expect(stream).toContainText("Listen.");
  api.detail = savedTurn(id);
  await retry.click();
  await expectSaved();
  await expect(notice).toHaveCount(0);
  expect(api).toMatchObject({ reads: 4, lists: 1 });
});

for (const event of ["reply-error", "reply-eof"]) {
  test("a late " + event + " after navigation cannot start another recovery", async ({ page, isMobile }) => {
    const { api } = await startReply(page);
    await page.route("**/api/ai/chats/other", route => route.fulfill({ json: { chat: other } }));
    if (isMobile) await page.locator(".ai-chat-mobile-chats").click();
    await page.locator(".ai-chat-list-item", { hasText: other.title }).click();
    await expect(page.locator(".ai-chat-conversation-title")).toContainText(other.title);
    const draft = page.getByLabel("Your practice request");
    await draft.fill("Question in the next chat.");
    await page.evaluate(name => window.dispatchEvent(new Event(name)), event);
    await page.clock.fastForward(31_000);
    await expect(draft).toHaveValue("Question in the next chat.");
    expect(api).toMatchObject({ reads: 0, lists: 0, cancels: 0 });
    expect(await page.evaluate(() => sessionStorage.posts)).toBe("1");
  });
}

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

test("a buffered manual history retry cannot overwrite a new reply or draft", async ({ page }) => {
  const { api, chunk, stop } = await startReply(page);
  api.failReads = 2;
  await chunk({ type: "finish", finishReason: "stop" });
  await expect(page.getByText(checkFailed)).toBeVisible();
  const held = await holdNextDetail(page);
  const retry = page.getByRole("button", { name: "Retry", exact: true });
  await retry.click();
  await held.buffered();
  await expect(retry).toBeDisabled();
  const draft = page.getByLabel("Your practice request");
  await draft.fill("My next question.");
  await page.locator(".ai-chat-send").click();
  await expect(stop).toBeVisible();
  await draft.fill("Another draft.");
  await held.release();
  await expect(page.getByText(checkFailed)).toHaveCount(0);
  await expect(page.locator('[data-chat-message-id="next-answer"]')).toContainText("Listen.");
  await expect(draft).toHaveValue("Another draft.");
  expect(api).toMatchObject({ reads: 3, lists: 1, cancels: 0 });
  expect(await page.evaluate(() => sessionStorage.posts)).toBe("2");
});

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
