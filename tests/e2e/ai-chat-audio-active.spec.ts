import { expect, test, type Page } from "@playwright/test";
import en from "../../locales/en.json" with { type: "json" };
import { chatDetail, chatMessage } from "./helpers/chat";
import { clipCount, expectIdlePlayer, passagePlayer, setupSpeech } from "./helpers/chat-audio";

test.use({ serviceWorkers: "block" });

const selected = { text: "The whole town was quiet.", voice: "am_michael", speed: 1.1 };
function passage(id: string, audio: object = selected) {
  return chatMessage({
    id, sequence: 1, role: "assistant", clientMessageId: id + "-turn", status: "complete",
    content: "Listen first.\n```unmumble-v1\n" + JSON.stringify({ audio }) + "\n```",
  });
}

async function longRecording(page: Page, samples = false) {
  await page.addInitScript(() => {
    localStorage.setItem("audio-model", "ready");
    localStorage.setItem("hold-synthesis", "long");
  });
  const messages = [passage("previous")];
  if (samples) messages.push({ ...passage("samples", { samples: ["bf_emma"], speed: 1 }), sequence: 2 });
  await setupSpeech(page, messages);
  const card = page.getByRole("region", { name: "Listening passage" });
  await card.getByRole("button", { name: "Create audio" }).click();
  await expect(card.getByRole("progressbar")).toHaveJSProperty("position", 0.6);
  const stop = card.getByRole("button", { name: en["speech.stop"], exact: true });
  const listenEarly = async () => {
    await card.getByRole("button", { name: en["speech.early"] }).click();
    await expect(stop).toBeVisible();
  };
  const finish = () => page.evaluate(() => window.dispatchEvent(new Event("finish-synthesis")));
  return { card, stop, listenEarly, finish, ...passagePlayer(card) };
}

test("Listen now hands the current position to the full track before the audio ends", async ({ page, isMobile }) => {
  await page.addInitScript(() => {
    // Observe the real Web Audio clock and gain independently of the player UI.
    const createGain = AudioContext.prototype.createGain;
    AudioContext.prototype.createGain = function () {
      const gain = createGain.call(this);
      Object.defineProperty(window, "previewGain", { get: () => gain.gain.value, configurable: true });
      return gain;
    };
    const start = AudioBufferSourceNode.prototype.start;
    AudioBufferSourceNode.prototype.start = function (...args) {
      if (!Object.hasOwn(window, "elapsedPreview")) {
        Object.defineProperty(window, "elapsedPreview", { get: () => this.context.currentTime - (args[0] || 0) });
      }
      return start.apply(this, args);
    };
  });
  const { card, engine, position: seek, mute, unmute, volume, pause, play, listenEarly, stop } = await longRecording(page);
  await listenEarly();
  await page.waitForFunction(() => Reflect.get(window, "elapsedPreview") > 1.1);
  const elapsed = await page.evaluate(() => {
    const position: number = Reflect.get(window, "elapsedPreview");
    window.dispatchEvent(new Event("finish-synthesis"));
    return position;
  });
  await expect(card.getByRole("progressbar")).toHaveCount(0);
  await expect(seek).toBeVisible({ timeout: 1_500 });
  await expect(stop).toHaveCount(0);
  await expect(seek).toHaveAttribute("max", "8");
  await expect(card).toContainText(/0:0[1-7]\s*\/\s*0:08/);
  const position = () => seek.evaluate((el: HTMLInputElement) => el.valueAsNumber);
  await expect.poll(position).toBeGreaterThanOrEqual(elapsed - 0.1);
  const current = await position();
  expect(current).toBeLessThan(elapsed + 1.5);
  await expect.poll(position).toBeGreaterThan(current);
  const gain = () => page.evaluate(() => Reflect.get(window, "previewGain"));
  await mute.press("Space");
  await expect(unmute).toBeFocused();
  await expect.poll(gain).toBe(0);
  await unmute.press("Space");
  await expect.poll(gain).toBe(1);
  let level = 1;
  if (isMobile) await expect(volume).toBeHidden();
  else {
    // Two quick keys can arrive before the first native volumechange.
    await engine.evaluate(el => el.addEventListener("volumechange", event => event.stopImmediatePropagation(),
      { capture: true, once: true }));
    await volume.press("ArrowLeft");
    await volume.press("ArrowLeft");
    level = 0.98;
    await expect(volume).toHaveValue("98");
    await expect.poll(gain).toBeCloseTo(level, 4);
  }
  await expect(engine).toHaveJSProperty("paused", true);
  await pause.press("Space");
  await expect(play).toBeFocused();
  await expect(seek).toBeVisible();
  await expect(engine).toBeHidden();
  await expect(engine).toHaveJSProperty("duration", 8);
  await expect(engine).toHaveJSProperty("volume", level);
  const atPause = await engine.evaluate((el: HTMLAudioElement) => el.currentTime);
  expect(atPause).toBeGreaterThanOrEqual(current - 0.1);
  await expect.poll(async () => Math.abs(await position() - atPause)).toBeLessThan(0.15);
  await expect.poll(() => clipCount(page)).toBe(1);
  await expect(engine).toHaveJSProperty("paused", true);
  expect(await page.evaluate(() => localStorage.getItem("synthesis-count"))).toBe("1");
});

test("seeking during early playback keeps playing with focus and mute intact", async ({ page }) => {
  const { engine, position, pause, mute, unmute, listenEarly, finish } = await longRecording(page);
  await listenEarly();
  await finish();
  await mute.click();
  await position.click(); // Middle of the 8 s track.
  await expect(engine).toHaveJSProperty("paused", false);
  await expect(engine).toHaveJSProperty("muted", true);
  await expect(unmute).toBeVisible();
  await expect(pause).toBeVisible();
  const current = await engine.evaluate((el: HTMLAudioElement) => el.currentTime);
  expect(current).toBeGreaterThan(3.8);
  expect(current).toBeLessThan(5);
  await position.press("Home");
  await expect(position).toBeFocused();
  expect(await engine.evaluate((el: HTMLAudioElement) => el.currentTime)).toBeLessThan(1);
  await expect(engine).toHaveJSProperty("paused", false);
});

test("switching from early playback to a sample pauses the track at its actual position", async ({ page }) => {
  const { engine, play, pause, position, listenEarly, finish } = await longRecording(page, true);
  await listenEarly();
  await finish();
  await expect(pause).toBeVisible();
  const elapsed = () => position.evaluate((el: HTMLInputElement) => el.valueAsNumber);
  await expect.poll(elapsed).toBeGreaterThan(0.5);
  const before = await elapsed();
  await page.getByRole("button", { name: "Voice sample · Emma" }).click();
  await expect(page.getByRole("button", { name: "Stop audio · Emma" })).toBeVisible();
  await expect(play).toBeVisible();
  await expect(engine).toHaveJSProperty("paused", true);
  const paused = await engine.evaluate((el: HTMLAudioElement) => el.currentTime);
  expect(paused).toBeGreaterThanOrEqual(before - 0.1);
  expect(paused).toBeLessThan(8);
  await expect.poll(async () => Math.abs(await elapsed() - paused)).toBeLessThan(0.1);
});

test("Transcript toggles from the whole row and keyboard without interrupting playback", async ({ page }) => {
  const { card, engine, group, play, pause, finish } = await longRecording(page);
  await finish();
  await play.click();
  await expect(pause).toBeVisible();
  const summary = card.locator("summary");
  const text = card.locator("details p");
  await expect(summary).toHaveText(en["speech.transcript"]);
  await expect(text).toBeHidden();
  const row = (await summary.boundingBox())!;
  expect(row.height).toBeGreaterThanOrEqual(44);
  expect(row.width).toBeGreaterThanOrEqual((await group.boundingBox())!.width - 1);
  const time = () => engine.evaluate((el: HTMLAudioElement) => el.currentTime);
  await expect.poll(time).toBeGreaterThan(0);
  const before = await time();
  await summary.click({ position: { x: row.width - 4, y: row.height / 2 } });
  await expect(text).toBeVisible();
  await expect(text).toHaveText(selected.text);
  await summary.press("Space");
  await expect(summary).toBeFocused();
  await expect(text).toBeHidden();
  await summary.press("Enter");
  await expect(text).toBeVisible();
  await expect(engine).toHaveJSProperty("paused", false);
  await expect.poll(time).toBeGreaterThan(before);
});

test("a finished track supports paused keyboard seeking and plays exclusively with voice samples", async ({ page }) => {
  const { card, engine, position, play, pause, mute, unmute, finish } = await longRecording(page, true);
  await finish();
  await expectIdlePlayer(card, 8);
  await position.press("ArrowRight");
  await expect(position).toBeFocused();
  const time = await position.evaluate((el: HTMLInputElement) => el.valueAsNumber);
  expect(time).toBeGreaterThan(0);
  await expect(engine).toHaveJSProperty("currentTime", time);
  await expect(engine).toHaveJSProperty("paused", true);
  await mute.press("Enter");
  await expect(unmute).toBeFocused();
  await expect(engine).toHaveJSProperty("muted", true);
  await unmute.press("Enter");
  await expect(engine).toHaveJSProperty("muted", false);
  await play.click();
  await expect(pause).toBeVisible();
  const demo = page.getByRole("button", { name: "Voice sample · Emma" });
  await demo.click();
  await expect(engine).toHaveJSProperty("paused", true);
  await expect(page.getByRole("button", { name: "Stop audio · Emma" })).toBeVisible();
  await play.click();
  await expect(engine).toHaveJSProperty("paused", false);
  await expect(demo).toBeVisible();
  await expect(page.locator(".speech-sample audio")).toHaveJSProperty("paused", true);
});

test("a denied Play can be retried without synthesizing the track again", async ({ page }) => {
  const { card, engine, play, pause, finish } = await longRecording(page);
  await finish();
  await expect(play).toBeVisible();
  await engine.evaluate((el: HTMLAudioElement) => {
    const original = el.play;
    el.play = () => {
      el.play = original;
      return Promise.reject(new DOMException("Denied", "NotAllowedError"));
    };
  });
  await play.click();
  await expect(card.getByRole("alert")).toBeVisible();
  await expect(engine).toHaveJSProperty("paused", true);
  await play.click();
  await expect(pause).toBeVisible();
  await expect(card.getByRole("alert")).toHaveCount(0);
  await expect(engine).toHaveJSProperty("paused", false);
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
  await expect(passagePlayer(card).engine).toHaveJSProperty("paused", true);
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
  if (mode === "normal") {
    // The existing passage can be created only after the device check succeeds.
    await expect(page.getByRole("button", { name: "Create audio" })).toBeVisible();
  }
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
    const { content, clientMessageId, supportsChatAudio } = route.request().postDataJSON();
    if (mode === "normal") expect(supportsChatAudio).toBe(true);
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
