import { expect, test, type Locator, type Page } from "@playwright/test";
import en from "../../locales/en.json" with { type: "json" };
import ru from "../../locales/ru.json" with { type: "json" };
import de from "../../locales/de.json" with { type: "json" };
import { chatDetail, chatMessage, mockAuthenticatedChat } from "./helpers/chat";

test.use({ serviceWorkers: "block" });
const url = "/chat?chat=chat-1&view=focus";
const text = "A quick fox saw a brave bird cross a narrow bridge before sunrise.";
const words = ["quick", "fox", "saw", "brave", "bird", "cross", "narrow", "bridge", "before", "sunrise"];
const preference = { voice: "bf_emma", speed: 0.9 };
const message = chatMessage({
  id: "passage-1", sequence: 1, status: "complete", role: "assistant", clientMessageId: "prompt-1",
  content: "Listen first.\n```unmumble-v1\n" + JSON.stringify({ audio: { ...preference, text, words } }) + "\n```",
});

const attachment = (sequence: number, audio: object) => ({
  ...message, sequence, id: "choice-" + sequence, clientMessageId: "turn-" + sequence,
  content: "```unmumble-v1\n" + JSON.stringify({ audio }) + "\n```",
});

async function setup(page: Page, messages = [message]) {
  await mockAuthenticatedChat(page, () => chatDetail(messages));
  const writes: unknown[] = [];
  let saved: unknown = null;
  await page.route("**/api/settings/voice", route => {
    if (route.request().method() === "PUT") {
      const body = route.request().postDataJSON();
      writes.push(body);
      saved = body.preference;
    }
    return route.fulfill({ json: { accountId: "user-1", preference: saved } });
  });
  // Keep the entire interface, IndexedDB, compression and audio element real.
  // Replace only the on-device runtime with a deterministic 2 s test signal.
  await page.route("**/lib/kokoro/index.ts*", route => route.fulfill({ contentType: "application/javascript", body: `
    import { wav } from "/lib/kokoro/audio.ts";
    export const demoUrl = () => URL.createObjectURL(wav([new Float32Array(24000 * 4)]));
    const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
    const total = 368444206;
    export async function getModelState() {
      const state = localStorage.getItem("audio-model");
      const ready = state === "ready";
      return { supported: true, native: true, ready, total, loaded: ready ? total : state === "partial" ? 123000000 : 0 };
    }
    export async function downloadModel({ wifiOnly }) {
      if (!wifiOnly) throw Error();
      localStorage.setItem("audio-model","ready");
    }
    export async function removeModel() { localStorage.removeItem("audio-model"); }
    export async function synthesize({ text, voice, speed, signal, onChunk }) {
      localStorage.setItem("synthesized", JSON.stringify({text,voice,speed}));
      const tone = Float32Array.from({ length: 24000 }, (_, i) => 0.1 * Math.sin(i / 12));
      onChunk(tone, .5);
      await sleep(900);
      signal.throwIfAborted();
      onChunk(tone, 1);
      return wav([tone,tone]);
    }
  ` }));
  await page.goto(url);
  return writes;
}

async function expectNoFollowUps(card: Locator, labels = en) {
  for (const name of [labels["chat.translate"], labels["speech.check"]]) {
    await expect(card.getByRole("button", { name, exact: true })).toBeHidden();
  }
}

async function checkPassageLayout(page: Page, compact: boolean, main: string, labels = en) {
  const card = page.getByRole("region", { name: labels["exercise.audio"] });
  const button = (name: string) => card.getByRole("button", { name, exact: true });
  await expect(button(main)).toBeVisible();
  await expect(button(labels["speech.save"])).toBeHidden();
  await expect(button("Save voice and pace")).toBeHidden();
  await expectNoFollowUps(card, labels);
  await expect(card.locator("summary")).toBeVisible();
  const bounds = await card.evaluate(el => {
    const css = getComputedStyle(el);
    return {
      available: el.clientWidth - parseFloat(css.paddingLeft) - parseFloat(css.paddingRight),
      overflow: [el, ...el.querySelectorAll("button")].filter(node => node.scrollWidth > node.clientWidth + 1)
        .map(node => node.textContent),
    };
  });
  expect(bounds.overflow).toEqual([]);
  if (compact) {
    const primary = (await button(main).boundingBox())!;
    expect(Math.abs(primary.width - bounds.available), "full-width action").toBeLessThanOrEqual(1);
  }
  if (main === labels["speech.downloadCreate"] || main === labels["speech.resume"]) {
    const sample = button(labels["speech.demo"]);
    await expect(sample).toHaveCount(1);
    await expect(sample).toBeEnabled();
  }
}

async function checkFollowUps(card: Locator, compact: boolean) {
  const [translate, check] = await Promise.all(["Translate", "Check comprehension"].map(async name => {
    const button = card.getByRole("button", { name, exact: true });
    await expect(button).toBeVisible();
    await expect(button).toBeEnabled();
    return (await button.boundingBox())!;
  }));
  expect(Math.abs(translate.y - check.y), "same row").toBeLessThanOrEqual(1);
  expect(Math.abs(translate.height - check.height), "same height").toBeLessThanOrEqual(1);
  expect(translate.x + translate.width).toBeLessThanOrEqual(check.x);
  if (compact) expect(Math.abs(translate.width - check.width), "equal columns").toBeLessThanOrEqual(1);
  await expect(card.getByRole("button", { name: /^(Use by default|Save voice and pace)$/ })).toBeHidden();
}

for (const [locale, labels] of Object.entries({ en, ru, de })) {
  test("listening passage shows just the sample and download controls in " + locale, async ({ page, isMobile }) => {
    await page.addInitScript(lang => localStorage.setItem("unmumble:interface-language", lang), locale);
    await setup(page);
    const card = page.locator(".speech-card");
    const download = card.getByRole("button", { name: labels["speech.downloadCreate"], exact: true });
    await expect(download).toBeVisible();
    await expect(download).not.toContainText(/\d/);
    await expect(card).toContainText(labels["speech.downloadNotice"].replace("{size}", "369"));
    await expect(card).not.toContainText(/Kokoro|FP32/i);
    expect((await card.innerText()).match(/\b369\b/g)).toHaveLength(1);
    for (const width of isMobile ? [320, 360, 390, 585] : [1280, 1440]) {
      await page.setViewportSize({ width, height: 900 });
      await checkPassageLayout(page, !!isMobile, labels["speech.downloadCreate"], labels);
    }
  });
}

test("interrupted download shows only the remaining size outside the resume button", async ({ page, isMobile }) => {
  await page.addInitScript(() => localStorage.setItem("audio-model", "partial"));
  await setup(page);
  const card = page.locator(".speech-card");
  await expect(card).toContainText("246 MB left to download.");
  await expect(card).not.toContainText(/Kokoro|FP32|369/i);
  expect((await card.innerText()).match(/\b246\b/g)).toHaveLength(1);
  await checkPassageLayout(page, !!isMobile, "Resume download");
});

test("only playing the finished passage unlocks follow-ups for new and cached audio", async ({ page, isMobile }) => {
  const writes = await setup(page, [message, attachment(2, { samples: [preference.voice, "am_michael"], speed: preference.speed })]);
  const card = page.getByRole("region", { name: "Listening passage" });
  await expect(card).toContainText("Emma");
  await expect(card.locator("p")).toBeHidden();
  await expect(card.getByRole("checkbox")).toBeChecked();
  const sample = card.getByRole("button", { name: "Voice sample" });
  await sample.click();
  const stop = card.getByRole("button", { name: "Stop audio", exact: true });
  await expect(stop).toBeVisible();
  await expectNoFollowUps(card);
  await stop.click();
  await expect(sample).toBeEnabled();
  expect(await page.evaluate(() => localStorage.getItem("synthesized"))).toBeNull();
  await card.getByRole("button", { name: "Download voice model", exact: true }).click();
  await expect(card.getByRole("progressbar")).toBeVisible();
  const audio = card.locator("audio[controls]");
  await expect(audio).toBeVisible();
  await expect(audio).toHaveJSProperty("paused", true);
  await expectNoFollowUps(card);
  // A play request can still be buffering. Wait for actual playback.
  await audio.dispatchEvent("play");
  await expectNoFollowUps(card);
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem("synthesized")!))).toEqual({ text, ...preference });
  await card.getByRole("combobox").selectOption("0.75");
  await expect(audio).toHaveJSProperty("playbackRate", 0.75);
  await card.getByRole("button", { name: "Loop" }).click();
  await expect(audio).toHaveJSProperty("loop", true);
  await audio.evaluate((el: HTMLAudioElement) => el.play());
  await expect(audio).toHaveJSProperty("paused", false);
  await checkFollowUps(card, !!isMobile);
  await card.locator("summary").click();
  await expect(card.locator("mark")).toHaveCount(10);
  expect(writes).toEqual([]);
  const picker = page.getByRole("region", { name: en["speech.voices"] });
  await picker.getByRole("button", { name: "Use by default", exact: true }).first().click();
  await expect.poll(() => writes.length).toBe(1);
  expect(writes).toEqual([{ accountId: "user-1", preference }]);
  await card.getByRole("button", { name: "Check comprehension" }).click();
  await expect(page.locator(".ai-chat-composer textarea").first()).toHaveValue("Ask me one question at a time about this listening passage. Wait for my answer.");
  await page.evaluate(() => localStorage.removeItem("synthesized"));
  await page.reload();
  await checkPassageLayout(page, !!isMobile, "Listen");
  await card.getByRole("button", { name: "Listen", exact: true }).click();
  await expect(audio).toHaveJSProperty("paused", false);
  await checkFollowUps(card, !!isMobile);
  expect(await page.evaluate(() => localStorage.getItem("synthesized"))).toBeNull();
  await card.getByRole("button", { name: "Translate", exact: true }).click();
  await expect(page.locator(".ai-chat-composer textarea").first()).toHaveValue("Translate this passage for me.");
  await page.goto("/settings");
  await page.getByRole("button", { name: "Reset voice and pace" }).click();
  await expect.poll(() => writes.at(-1)).toEqual({ accountId: "user-1", preference: null });
  await page.getByRole("button", { name: /Clear saved audio/ }).click();
  await page.getByRole("button", { name: /Remove speech model/ }).click();
  await expect(page.getByRole("button", { name: /Download model/ })).toBeVisible();
  await page.goto(url);
  await expect(card.getByRole("button", { name: "Download voice model", exact: true })).toBeVisible();
});

test("early listening and cancellation never cache partial clips or run again on reload", async ({ page, isMobile }) => {
  await setup(page);
  const card = page.locator(".speech-card");
  await card.getByRole("button", { name: "Download voice model", exact: true }).click();
  await card.getByRole("button", { name: "Listen as it’s generated" }).click();
  const stop = card.getByRole("button", { name: "Stop audio", exact: true });
  await expect(stop).toBeVisible();
  await expectNoFollowUps(card);
  await stop.click();
  await expect(card.getByRole("button", { name: "Listen as it’s generated" })).toBeVisible();
  await card.getByRole("button", { name: "Cancel" }).click();
  await checkPassageLayout(page, !!isMobile, "Create audio");
  await page.evaluate(() => localStorage.removeItem("synthesized"));
  await page.reload();
  await expect(card.getByRole("button", { name: "Create audio" })).toBeVisible();
  expect(await page.evaluate(() => localStorage.getItem("synthesized"))).toBeNull();
});

test("switching accounts, deleting a chat and signing out clear local clips but keep the model", async ({ page, isMobile }) => {
  await setup(page);
  const card = page.locator(".speech-card");
  const count = () => page.evaluate(() => new Promise<number>((resolve, reject) => {
    const open = indexedDB.open("unmumble-chat-audio");
    open.onerror = () => reject(open.error);
    open.onsuccess = () => {
      const request = open.result.transaction("audio").objectStore("audio").count();
      open.result.close();
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    };
  }));
  await card.getByRole("button", { name: "Download voice model", exact: true }).click();
  await expect.poll(count).toBe(1);

  await page.route("**/api/session", route => route.fulfill({ json: { user: { id: "another-user" } } }));
  await page.reload();
  await expect.poll(count).toBe(0);
  await card.getByRole("button", { name: "Create audio" }).click();
  await expect.poll(count).toBe(1);

  await page.route("**/api/ai/chats/chat-1", route => route.request().method() === "DELETE"
    ? route.fulfill({ json: { deleted: true } }) : route.fallback());
  if (isMobile) await page.locator(".ai-chat-mobile-chats").click();
  await page.getByRole("button", { name: "Actions for Reliability practice" }).click();
  const confirm = page.getByRole("button", { name: "Delete chat" });
  await confirm.click();
  await expect(page.getByText("Delete this chat?")).toBeVisible();
  await confirm.click();
  await expect.poll(count).toBe(0);

  await page.goto(url);
  await card.getByRole("button", { name: "Create audio" }).click();
  await expect.poll(count).toBe(1);
  await page.route("**/api/logout", route => route.fulfill({ json: {} }));
  await page.goto("/logout");
  await page.waitForURL(/\/$/);
  await expect.poll(count).toBe(0);
  expect(await page.evaluate(() => localStorage.getItem("audio-model"))).toBe("ready");
});

test("only the latest confirmed voice choice or reset shows as saved across the conversation", async ({ page }) => {
  await setup(page, [
    attachment(1, { samples: ["bf_emma", "bm_george"], speed: 1 }),
    { ...message, sequence: 2 },
    attachment(3, { reset: true }),
  ]);
  const cards = page.locator(".speech-card");
  const rows = cards.first().locator(".speech-row");
  await expect(cards.first().getByRole("button", { name: "Use by default", exact: true })).toHaveCount(2);
  await expect(cards.nth(1).getByRole("button", { name: /^(Use by default|Save voice and pace)$/ })).toBeHidden();
  const choices = [rows.first(), rows.last(), cards.last()];
  const actions = choices.map(choice => choice.getByRole("button", { name: /^(Use by default|Reset voice and pace)$/ }));
  const delayed = Promise.withResolvers<void>();
  await page.route("**/api/settings/voice", async route => {
    await delayed.promise;
    await route.fulfill({ status: 503, json: {} });
  }, { times: 1 });
  try {
    await actions[0].click();
    for (const action of actions) await expect(action).toBeDisabled();
  } finally { delayed.resolve(); }
  await expect(rows.first().getByRole("alert")).toBeVisible();
  for (const action of actions) await expect(action).toBeEnabled();

  for (const [index, choice] of choices.entries()) {
    await actions[index].click();
    await expect(choice.getByText("Change saved.", { exact: true })).toBeVisible();
    await expect(cards.getByText("Change saved.", { exact: true })).toHaveCount(1);
  }
});
