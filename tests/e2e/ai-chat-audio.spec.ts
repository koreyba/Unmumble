import { expect, test, type Page } from "@playwright/test";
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
      const ready = localStorage.getItem("audio-model") === "ready";
      return { supported: true, native: true, ready, total, loaded: ready ? total : 0 };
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

test("ten-word passage requires consent, saves only on confirmation and reuses local audio", async ({ page }) => {
  const writes = await setup(page);
  const card = page.locator(".speech-card");
  await expect(card).toContainText("Emma");
  await expect(card.locator("p")).toBeHidden();
  await expect(card.getByRole("checkbox")).toBeChecked();
  const sample = card.getByRole("button", { name: "Voice sample" });
  await sample.click();
  const stop = card.getByRole("button", { name: "Stop audio", exact: true });
  await expect(stop).toBeVisible();
  await stop.click();
  await expect(sample).toBeEnabled();
  expect(await page.evaluate(() => localStorage.getItem("synthesized"))).toBeNull();
  await card.getByRole("button", { name: "Download 369 MB and create audio" }).click();
  await expect(card.getByRole("progressbar")).toBeVisible();
  const audio = card.locator("audio[controls]");
  await expect(audio).toBeVisible();
  await expect(audio).toHaveJSProperty("paused", true);
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem("synthesized")!))).toEqual({ text, ...preference });
  await card.getByRole("combobox").selectOption("0.75");
  await expect(audio).toHaveJSProperty("playbackRate", 0.75);
  await card.getByRole("button", { name: "Loop" }).click();
  await expect(audio).toHaveJSProperty("loop", true);
  await audio.evaluate((el: HTMLAudioElement) => el.play());
  await expect(audio).toHaveJSProperty("paused", false);
  await card.locator("summary").click();
  await expect(card.locator("mark")).toHaveCount(10);
  expect(writes).toEqual([]);
  await card.getByRole("button", { name: "Save voice and pace" }).click();
  await expect.poll(() => writes.length).toBe(1);
  expect(writes).toEqual([{ accountId: "user-1", preference }]);
  await card.getByRole("button", { name: "Check comprehension" }).click();
  await expect(page.locator(".ai-chat-composer textarea").first()).toHaveValue("Ask me one question at a time about this listening passage. Wait for my answer.");
  await page.evaluate(() => localStorage.removeItem("synthesized"));
  await page.reload();
  await page.locator(".speech-card").getByRole("button", { name: "Listen", exact: true }).click();
  await expect(audio).toHaveJSProperty("paused", false);
  expect(await page.evaluate(() => localStorage.getItem("synthesized"))).toBeNull();
  await page.goto("/settings");
  await page.getByRole("button", { name: "Reset voice and pace" }).click();
  await expect.poll(() => writes.at(-1)).toEqual({ accountId: "user-1", preference: null });
  await page.getByRole("button", { name: /Clear saved audio/ }).click();
  await page.getByRole("button", { name: /Remove speech model/ }).click();
  await expect(page.getByRole("button", { name: /Download model/ })).toBeVisible();
  await page.goto(url);
  await expect(card.getByRole("button", { name: "Download 369 MB and create audio" })).toBeVisible();
});

test("early listening and cancellation never cache partial clips or run again on reload", async ({ page }) => {
  await setup(page);
  const card = page.locator(".speech-card");
  await card.getByRole("button", { name: /Download 369 MB/ }).click();
  await card.getByRole("button", { name: "Listen as it’s generated" }).click();
  const stop = card.getByRole("button", { name: "Stop audio", exact: true });
  await expect(stop).toBeVisible();
  await stop.click();
  await expect(card.getByRole("button", { name: "Listen as it’s generated" })).toBeVisible();
  await card.getByRole("button", { name: "Cancel" }).click();
  await expect(card.getByRole("button", { name: "Create audio" })).toBeVisible();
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
  await card.getByRole("button", { name: /Download 369 MB/ }).click();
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
  const attachment = (sequence: number, audio: object) => ({
    ...message, sequence, id: "choice-" + sequence, clientMessageId: "turn-" + sequence,
    content: "```unmumble-v1\n" + JSON.stringify({ audio }) + "\n```",
  });
  await setup(page, [
    attachment(1, { samples: ["bf_emma", "bm_george"], speed: 1 }),
    { ...message, sequence: 2 },
    attachment(3, { reset: true }),
  ]);
  const cards = page.locator(".speech-card");
  const rows = cards.first().locator(".speech-row");
  const choices = [rows.first(), rows.last(), cards.nth(1), cards.last()];
  const actions = choices.map(choice => choice.getByRole("button", { name: /^(Save|Reset) voice and pace$/ }));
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
