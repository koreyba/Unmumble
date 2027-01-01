import { expect, test, type Page } from "@playwright/test";
import en from "../../locales/en.json" with { type: "json" };
import { chatDetail, chatMessage } from "./helpers/chat";
import { clipCount, expectIdlePlayer, setupSpeech } from "./helpers/chat-audio";

test.use({ serviceWorkers: "block" });

const selected = { text: "The whole town was quiet.", voice: "am_michael", speed: 1.1 };
function passage(id: string, audio: object = selected) {
  return chatMessage({
    id, sequence: 1, role: "assistant", clientMessageId: id + "-turn", status: "complete",
    content: "Listen first.\n```unmumble-v1\n" + JSON.stringify({ audio }) + "\n```",
  });
}

test("Listen now hands the current position to the full track before the audio ends", async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem("audio-model", "ready");
    localStorage.setItem("hold-synthesis", "long");
    // Measure real Web Audio progress independently of the final HTML player.
    const start = AudioBufferSourceNode.prototype.start;
    AudioBufferSourceNode.prototype.start = function (...args) {
      if (!Object.hasOwn(window, "elapsedPreview")) {
        Object.defineProperty(window, "elapsedPreview", { get: () => this.context.currentTime - (args[0] || 0) });
      }
      return start.apply(this, args);
    };
  });
  await setupSpeech(page, [passage("previous")]);
  const card = page.getByRole("region", { name: "Listening passage" });
  const audio = card.locator("audio[controls]");
  const stop = card.getByRole("button", { name: en["speech.stop"], exact: true });
  await card.getByRole("button", { name: "Create audio" }).click();
  await card.getByRole("button", { name: en["speech.early"] }).click();
  await expect(stop).toBeVisible();
  await page.waitForFunction(() => Reflect.get(window, "elapsedPreview") > 1.1);
  const elapsed = await page.evaluate(() => {
    const position: number = Reflect.get(window, "elapsedPreview");
    window.dispatchEvent(new Event("finish-synthesis"));
    return position;
  });
  await expect(card.getByRole("progressbar")).toHaveCount(0);
  const seek = card.getByRole("slider", { name: en["trainer.position"] });
  await expect(seek).toBeVisible({ timeout: 1_500 });
  await expect(stop).toHaveCount(0);
  await expect(seek).toHaveAttribute("max", "8");
  await expect(card).toContainText(/0:0[1-7]\s*\/\s*0:08/);
  const position = () => seek.evaluate((el: HTMLInputElement) => el.valueAsNumber);
  await expect.poll(position).toBeGreaterThanOrEqual(elapsed - 0.1);
  const current = await position();
  expect(current).toBeLessThan(elapsed + 1.5);
  await expect.poll(position).toBeGreaterThan(current);
  await expect(audio).toHaveJSProperty("paused", true);
  await card.getByRole("button", { name: en["trainer.pause"] }).click();
  await expect(seek).toHaveCount(0);
  await expect(audio).toBeVisible();
  await expect(audio).toHaveJSProperty("duration", 8);
  await expect(audio).toHaveJSProperty("paused", true);
  expect(await audio.evaluate((el: HTMLAudioElement) => el.currentTime)).toBeGreaterThanOrEqual(current - 0.1);
  await expect.poll(() => clipCount(page)).toBe(1);
  await expect(audio).toHaveJSProperty("paused", true);
  expect(await page.evaluate(() => localStorage.getItem("synthesis-count"))).toBe("1");
});

test("stopping an early preview keeps the completed audio paused", async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("hold-synthesis", "long"));
  await setupSpeech(page, [passage("previous")]);
  const card = page.getByRole("region", { name: "Listening passage" });
  await page.getByRole("button", { name: "Download voice model" }).click();
  await card.getByRole("button", { name: en["speech.early"] }).click();
  await card.getByRole("button", { name: en["speech.stop"], exact: true }).click();
  await page.evaluate(() => window.dispatchEvent(new Event("finish-synthesis")));
  await expectIdlePlayer(card, 8);
  await expect.poll(() => clipCount(page)).toBe(1);
  await expect(card.locator("audio[controls]")).toHaveJSProperty("paused", true);
});

async function liveChat(page: Page, mode: "normal" | "new" | "retry" | "samples" | "held" = "normal") {
  await page.addInitScript(mode => {
    localStorage.setItem("audio-model", "ready");
    if (mode === "new") localStorage.setItem("hold-synthesis", "true");
    if (mode === "retry") localStorage.setItem("fail-synthesis", "1");
  }, mode);
  const initial = mode === "retry" ? [
    chatMessage({ id: "question", sequence: 1, role: "user", content: "Try again.", status: "complete", clientMessageId: "retry" }),
    chatMessage({ id: "reply", sequence: 2, role: "assistant", content: "", status: "failed", errorCode: "provider_timeout", clientMessageId: "retry" }),
  ] : [passage("previous")];
  await setupSpeech(page, initial);
  if (mode === "new") {
    const created = () => ({ ...chatDetail(initial), id: "created", title: "New chat" });
    await page.route("**/api/ai/chats", route => {
      if (route.request().method() === "POST") {
        initial.length = 0;
        return route.fulfill({ json: { chat: created() } });
      }
      return route.fulfill({ json: { chats: [created()], generationConfigured: true } });
    });
    await page.route("**/api/ai/chats/created", route => route.fulfill({ json: { chat: created() } }));
    await expect(page.getByLabel("Your practice request")).toBeEditable();
    if (await page.locator(".ai-chat-mobile-chats").isVisible()) await page.locator(".ai-chat-mobile-chats").click();
    await page.locator(".ai-chat-new").click();
    await expect(page).toHaveURL(/chat=created/);
  }
  const received = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  let posts = 0;
  await page.route("**/api/ai/chats/*/messages", async route => {
    posts++;
    const { content, clientMessageId } = route.request().postDataJSON();
    if (mode === "retry") initial.length = 0;
    const answer = passage("reply", mode === "samples" ? { samples: ["bf_emma"], speed: 1 } : selected);
    initial.push(
      chatMessage({ id: "question", role: "user", sequence: initial.length + 1, clientMessageId, status: "complete", content }),
      { ...answer, sequence: initial.length + 2, clientMessageId, updatedAt: "2026-09-01T10:01:00.000Z" },
    );
    received.resolve();
    if (mode === "held") await release.promise;
    const chunks = [
      { type: "start", messageId: answer.id }, { type: "text-start", id: "t" },
      { type: "text-delta", id: "t", delta: "Listen first." }, { type: "text-end", id: "t" },
      { type: "finish", finishReason: "stop" },
    ];
    await route.fulfill({ contentType: "text/event-stream",
      body: chunks.map(chunk => "data: " + JSON.stringify(chunk) + "\n\n").join("") + "data: [DONE]\n\n" });
  });
  const composer = page.getByLabel("Your practice request");
  if (mode === "retry") {
    await page.getByRole("button", { name: "Retry", exact: true }).click();
  } else {
    await composer.fill("Read me a short story.");
    await page.locator(".ai-chat-send").click();
  }
  await received.promise;
  const passages = page.getByRole("region", { name: "Listening passage" });
  const count = () => page.evaluate(() => Number(localStorage.getItem("synthesis-count") || 0));
  return { composer, passages, count, posts: () => posts, release: release.resolve };
}

test("only the newly saved passage is generated once and remains paused", async ({ page }) => {
  const { composer, passages, count, posts } = await liveChat(page);
  await expect(passages).toHaveCount(2);
  await expectIdlePlayer(passages.last(), 2);
  await expect(passages.first().getByRole("button", { name: "Create audio" })).toBeVisible();
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem("synthesized")!))).toEqual(selected);
  await expect.poll(() => clipCount(page)).toBe(1);
  await composer.fill("My next question.");
  await page.reload();
  await expectIdlePlayer(passages.last(), 2);
  await expect(passages.first().getByRole("button", { name: "Create audio" })).toBeVisible();
  expect(await count()).toBe(1);
  expect(posts()).toBe(1);
});

test("cancel on the first reply of a new chat survives editing and reopening", async ({ page }) => {
  const { composer, passages, count, posts } = await liveChat(page, "new");
  await passages.getByRole("button", { name: "Cancel" }).click({ timeout: 4000 });
  const create = passages.getByRole("button", { name: "Create audio" });
  await expect(create).toBeVisible();
  await composer.fill("Keep editing.");
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await expect(create).toBeVisible();
  await page.reload();
  await expect(create).toBeVisible();
  expect(await count()).toBe(1);
  expect(await clipCount(page)).toBe(0);
  expect(posts()).toBe(1);
});

test("a successful chat Retry allows one audio attempt, then a local error requires manual retry", async ({ page }) => {
  const { composer, passages, count, posts } = await liveChat(page, "retry");
  await expect(passages.getByRole("alert")).toBeVisible();
  await composer.fill("Keep typing.");
  await page.evaluate(() => localStorage.removeItem("fail-synthesis"));
  expect(await count()).toBe(1);
  await passages.getByRole("button", { name: "Create audio" }).click();
  await expectIdlePlayer(passages, 2);
  expect(await count()).toBe(2);
  expect(posts()).toBe(1);
});

test("a voice comparison never starts synthesis", async ({ page }) => {
  const { count } = await liveChat(page, "samples");
  await expect(page.getByRole("button", { name: "Voice sample · Emma" })).toBeVisible();
  expect(await count()).toBe(0);
});

test("a reply recovered by pressing Stop stays idle even when the server already saved it", async ({ page }) => {
  await page.route("**/api/ai/chats/*/messages/*/cancel", route => route.fulfill({ json: { cancelled: false } }));
  const { passages, release, count } = await liveChat(page, "held");
  try {
    await page.getByRole("button", { name: "Stop response" }).click();
    await expect(passages).toHaveCount(2);
    await expect(passages.getByRole("button", { name: "Create audio" })).toHaveCount(2);
    expect(await count()).toBe(0);
  } finally { release(); }
});

test("returning to a chat after a reply arrived elsewhere leaves both passages idle", async ({ page, isMobile }) => {
  const { passages, release, count } = await liveChat(page, "held");
  const other = { ...chatDetail([]), id: "created", title: "Another chat" };
  await page.route("**/api/ai/chats", route => route.request().method() === "POST"
    ? route.fulfill({ json: { chat: other } }) : route.fallback());
  try {
    if (isMobile) await page.locator(".ai-chat-mobile-chats").click();
    await page.locator(".ai-chat-new").click();
    await expect(page).toHaveURL(/chat=created/);
  } finally { release(); }
  if (isMobile) await page.locator(".ai-chat-mobile-chats").click();
  await page.locator(".ai-chat-list-item", { hasText: "Reliability practice" }).click();
  await expect(passages).toHaveCount(2);
  await expect(passages.getByRole("button", { name: "Create audio" })).toHaveCount(2);
  expect(await count()).toBe(0);
});
