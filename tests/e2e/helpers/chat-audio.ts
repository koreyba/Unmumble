import { chatDetail, mockAuthenticatedChat } from "./chat";
import { expect, type Locator, type Page } from "@playwright/test";
import en from "../../../locales/en.json" with { type: "json" };

export async function expectNoPlaybackActions(card: Locator) {
  await expect(card.getByRole("button", { name: /^(Loop|Translate|Check comprehension)$/ })).toHaveCount(0);
}

export function passagePlayer(card: Locator) {
  const group = card.getByRole("group", { name: en["exercise.audio"], exact: true });
  const button = (name: string) => group.getByRole("button", { name, exact: true });
  return {
    group, engine: card.locator("audio[data-chat-audio][preload=metadata]"),
    play: button(en["speech.play"]), pause: button(en["trainer.pause"]),
    mute: button(en["speech.mute"]), unmute: button(en["speech.unmute"]),
    position: group.getByRole("slider", { name: en["trainer.position"], exact: true }),
    volume: group.getByRole("slider", { name: en["speech.volume"], exact: true }),
  };
}

export async function expectIdlePlayer(card: Locator, seconds?: number) {
  const { engine, group, play, position, mute } = passagePlayer(card);
  await expect(play).toBeVisible();
  await expect(mute).toBeVisible();
  await expect(position).toBeVisible();
  await expect(card.getByRole("button", { name: "Listen", exact: true })).toHaveCount(0);
  await expect(card.getByRole("combobox")).toHaveCount(0);
  await expect(engine).toBeHidden();
  await expect(engine).toHaveJSProperty("controls", false);
  await expect(engine).toHaveAttribute("controlslist", /\bnoplaybackrate\b/);
  await expect(engine).toHaveJSProperty("playbackRate", 1);
  await expect(engine).toHaveJSProperty("autoplay", false);
  await expect(engine).toHaveJSProperty("paused", true);
  await expect(engine).toHaveJSProperty("currentTime", 0);
  const duration = await engine.evaluate((el: HTMLAudioElement) => el.duration);
  expect(Number.isFinite(duration) && duration > 0).toBe(true);
  if (seconds !== undefined) expect(duration).toBeCloseTo(seconds, 1);
  const time = "0:00 / " + Math.floor(duration / 60) + ":" + String(Math.floor(duration % 60)).padStart(2, "0");
  await expect(group.getByText(time, { exact: true })).toBeVisible();
  await expect(position).toHaveAttribute("aria-valuetext", time);
  await expect(position).toHaveJSProperty("valueAsNumber", 0);
  expect(Number(await position.getAttribute("max"))).toBeCloseTo(duration, 2);
  const bounds = (await group.boundingBox())!;
  const parent = (await card.boundingBox())!;
  expect(bounds.x).toBeGreaterThanOrEqual(parent.x);
  expect(bounds.x + bounds.width).toBeLessThanOrEqual(parent.x + parent.width + 1);
  return duration;
}

export async function checkPassagePlayback(card: Locator) {
  const { engine, play, pause } = passagePlayer(card);
  await play.press("Space");
  await expect(pause).toBeFocused();
  await expect.poll(() => engine.evaluate((el: HTMLAudioElement) => el.currentTime)).toBeGreaterThan(0.1);
  await expect(engine).toHaveJSProperty("loop", false);
  await expectNoPlaybackActions(card);
  await pause.press("Space");
  await expect(play).toBeFocused();
  await expect(engine).toHaveJSProperty("paused", true);
}

export async function setupSpeech(page: Page, messages: ReturnType<typeof chatDetail>["messages"]) {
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
  await mockSpeechRuntime(page);
  await page.goto("/chat?chat=chat-1&view=focus");
  return writes;
}

export async function mockSpeechRuntime(page: Page) {
  // Keep the entire interface, IndexedDB, compression and audio element real.
  // Replace only the on-device runtime with a deterministic 2 s test signal.
  await page.route("**/lib/kokoro/index.ts*", route => route.fulfill({ contentType: "application/javascript", body: `
    import { wav } from "/lib/kokoro/audio.ts";
    export function demoUrl(voice) {
      if (localStorage.getItem("bad-sample")) {
        localStorage.removeItem("bad-sample");
        return URL.createObjectURL(new Blob(["broken"], { type: "audio/mpeg" }));
      }
      const url = URL.createObjectURL(wav([new Float32Array(24000 * 4)]));
      localStorage.setItem(url, voice);
      return url;
    }
    const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
    const total = 368444206;
    export async function getModelState() {
      const state = localStorage.getItem("audio-model");
      const ready = state === "ready";
      return { supported: state !== "unsupported", native: true, ready, total,
        downloading: state === "installing", loaded: ready ? total : state === "partial" ? 123000000 : 0 };
    }
    export async function downloadModel({ wifiOnly }) {
      if (!wifiOnly) throw Error();
      localStorage.setItem("audio-model","ready");
    }
    export async function removeModel() { localStorage.removeItem("audio-model"); }
    export async function synthesize({ text, voice, speed, signal, onChunk }) {
      if (!(await getModelState()).ready) throw Error("Missing speech files");
      localStorage.setItem("synthesized", JSON.stringify({text,voice,speed}));
      localStorage.setItem("synthesis-count", String(Number(localStorage.getItem("synthesis-count")) + 1));
      if (localStorage.getItem("fail-synthesis")) throw Error("Test error");
      const hold = localStorage.getItem("hold-synthesis");
      const tone = Float32Array.from({ length: hold === "long" ? 96000 : 24000 }, (_, i) => 0.1 * Math.sin(i / 12));
      onChunk(tone, .6);
      if (hold) {
        await new Promise(resolve => {
          signal.addEventListener("abort", resolve, { once: true });
          window.addEventListener("finish-synthesis", resolve, { once: true });
        });
      } else await sleep(900);
      signal.throwIfAborted();
      onChunk(tone, 1);
      return wav([tone,tone]);
    }
  ` }));
}

export function clipCount(page: Page) {
  return page.evaluate(() => new Promise<number>((resolve, reject) => {
    const open = indexedDB.open("unmumble-chat-audio");
    open.onerror = () => reject(open.error);
    open.onsuccess = () => {
      const request = open.result.transaction("audio").objectStore("audio").count();
      open.result.close();
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    };
  }));
}
