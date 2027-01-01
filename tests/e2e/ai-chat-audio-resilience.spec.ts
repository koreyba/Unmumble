import { expect, test, type Page } from "@playwright/test";
import { chatDetail, chatMessage, mockAuthenticatedChat } from "./helpers/chat";
import { checkPassagePlayback, expectIdlePlayer } from "./helpers/chat-audio";

test.use({ serviceWorkers: "block" });
const url = "/chat?chat=chat-1&view=focus";
const passage = "A bird flew over a river.";
const recording = "Listen.\n```unmumble-v1\n" + JSON.stringify({ audio: { text: passage, voice: "af_heart", speed: 1 } }) + "\n```";

async function open(page: Page, mode: string, count = 1, content = recording) {
  const messages = Array.from({ length: count }, (_, i) => chatMessage({
    id: "m-" + i, sequence: i + 1, role: "assistant", clientMessageId: "c-" + i, status: "complete",
    content,
  }));
  await mockAuthenticatedChat(page, () => chatDetail(messages));
  await page.addInitScript(initial => {
    if (!localStorage.mode) localStorage.mode = initial;
    const original = IDBFactory.prototype.open;
    IDBFactory.prototype.open = function(name, version) {
      if (name === "unmumble-chat-audio") {
        sessionStorage.dbOpens = String(Number(sessionStorage.dbOpens || 0) + 1);
        if (localStorage.denyStorage) throw new DOMException("Denied", "SecurityError");
      }
      return original.call(this, name, version);
    };
  }, mode);
  await page.route("**/lib/kokoro/index.ts*", route => route.fulfill({ contentType: "application/javascript", body: `
    import { wav } from "/lib/kokoro/audio.ts";
    const count = key => localStorage[key] = String(Number(localStorage[key] || 0) + 1);
    export const demoUrl = () => { count("samples"); return ""; };
    export async function getModelState() {
      count("checks");
      const mode = localStorage.mode;
      if (mode === "broken") throw Error("unreadable");
      if (mode === "pending") return new Promise(() => {});
      const ready = mode === "ready" || mode === "generating";
      return { supported: true, ready, native: false, loaded: ready ? 1000000 : 0, total: 1000000, downloading: false };
    }
    export async function downloadModel() {
      count("installs");
      if (localStorage.mode === "quota") throw new DOMException("Full", "QuotaExceededError");
      localStorage.mode = "ready";
    }
    export async function synthesize({text, voice, speed, signal}) {
      count("generations");
      localStorage.synthesized = JSON.stringify({ text, voice, speed });
      if (localStorage.mode === "generating") return new Promise((_, reject) => {
        signal.addEventListener("abort", () => { count("aborts"); reject(signal.reason); });
      });
      return wav([new Float32Array(24000)]);
    }
  ` }));
  await page.goto(url);
}

const counters = (page: Page) => page.evaluate(() => ({
  checks: Number(localStorage.checks || 0), samples: Number(localStorage.samples || 0),
  installs: Number(localStorage.installs || 0), generations: Number(localStorage.generations || 0),
  opens: Number(sessionStorage.dbOpens || 0),
}));

test("a saved passage without voice or speed survives reload and uses Heart on explicit install", async ({ page }) => {
  const words = [
    "wake up", "get up", "put on", "head out", "pick up", "drop off", "stop by", "look for",
    "run into", "catch up", "set up", "hand out", "pack up", "go back", "take off", "lie down",
  ];
  const text = "I wake up, get up, put on my coat and head out. I pick up the mail and drop off a parcel. " +
    "I stop by the park to look for my team. I run into a friend and we catch up. " +
    "We set up a table, hand out maps and pack up. I go back home, take off my coat and lie down.";
  const followUp = "Which phrasal verbs did you hear?";
  const content = "Listen first.\n\n```unmumble-v1\n" + JSON.stringify({ audio: { text, words } }) + "\n```\n\n" + followUp;
  let requests = 0;
  await page.route("**/api/ai/chats/*/messages", route => { requests++; return route.abort(); });
  await open(page, "missing", 1, content);
  const install = page.getByRole("region", { name: "Voice model" }).getByRole("button", { name: "Download voice model" });
  for (const reload of [false, true]) {
    if (reload) await page.reload();
    await expect(page.getByText(followUp)).toBeVisible();
    await expect(page.getByRole("region", { name: "Interactive exercise" })).toHaveCount(0);
    await expect(page.locator(".chat-exercise [role=alert]")).toHaveCount(0);
    await expect(install).toBeVisible();
    expect(await counters(page)).toMatchObject({ installs: 0, generations: 0 });
  }
  await install.click();
  const player = page.getByRole("region", { name: "Listening passage" });
  await expect(player.locator("audio[controls]")).toBeVisible();
  await expect(player.locator(".speech-voice")).toHaveText(/Heart .* 1×/);
  expect(await page.evaluate(() => JSON.parse(localStorage.synthesized))).toEqual({ text, voice: "af_heart", speed: 1 });
  await player.locator("summary").click();
  await expect(player.locator("details p")).toHaveText(text);
  await expect(player.locator("mark")).toHaveText(words);
  expect(await counters(page)).toMatchObject({ installs: 1, generations: 1 });
  expect(requests).toBe(0);
});

for (const mode of ["broken", "pending"]) {
  test("model state " + mode + " leaves text available and supports manual retry", async ({ page }) => {
    await open(page, mode);
    const card = page.locator(".speech-card");
    await expect(card.getByRole("button", { name: "Retry" })).toBeVisible({ timeout: 10000 });
    await card.locator("summary").click();
    await expect(card.locator("details p")).toHaveText(passage);
    await page.evaluate(() => { localStorage.mode = "ready"; });
    await card.getByRole("button", { name: "Retry" }).click();
    await expect(card.getByRole("button", { name: "Create audio" })).toBeVisible();
    expect(await counters(page)).toMatchObject({ generations: 0, installs: 0 });
  });
}

test("ordinary messages do not wait for a stalled model check or missing IndexedDB", async ({ page }) => {
  await page.addInitScript(() => Object.defineProperty(window, "indexedDB", { value: undefined }));
  await page.route("**/api/ai/chats/*/messages", route => route.fulfill({ status: 503, json: {} }));
  await open(page, "pending");
  await expect.poll(() => counters(page)).toMatchObject({ checks: 1 });
  await page.locator(".ai-chat-composer textarea").first().fill("Explain a word");
  const [request] = await Promise.all([
    page.waitForRequest("**/api/ai/chats/*/messages"),
    page.getByRole("button", { name: "Send message", exact: true }).click(),
  ]);
  expect(request.postDataJSON()).toMatchObject({ content: "Explain a word" });
  expect(request.postDataJSON().supportsChatAudio).not.toBe(true);
  await expect(page.locator(".speech-card").getByRole("button", { name: "Retry" })).toHaveCount(0);
});

test("a long history shares state checks and does not prepare demos or audio on typing", async ({ page }) => {
  await open(page, "missing", 40);
  await expect(page.getByRole("region", { name: "Voice model" })).toHaveCount(40);
  await page.locator(".ai-chat-composer textarea").first().fill("Listen again");
  expect(await counters(page)).toEqual({ opens: 1, checks: 1, samples: 0, installs: 0, generations: 0 });
  await page.evaluate(() => {
    window.dispatchEvent(new Event("focus"));
    document.dispatchEvent(new Event("visibilitychange"));
  });
  await expect.poll(() => counters(page)).toEqual({ opens: 2, checks: 2, samples: 0, installs: 0, generations: 0 });
});

test("quota failure retries only on request, and audio still plays with IndexedDB denied", async ({ page }) => {
  await open(page, "quota");
  const download = page.getByRole("button", { name: "Download voice model" });
  await download.click();
  await expect(page.locator(".speech-card [role=alert]")).toContainText("Free up storage");
  expect(await counters(page)).toMatchObject({ installs: 1, generations: 0 });
  await page.evaluate(() => { localStorage.mode = "missing"; localStorage.denyStorage = "yes"; });
  await download.click();
  const audio = page.locator("audio[controls]");
  await expect(audio).toBeVisible();
  await audio.evaluate((el: HTMLAudioElement) => el.play());
  await checkPassagePlayback(page.getByRole("region", { name: "Listening passage" }));
  expect(await counters(page)).toMatchObject({ installs: 2, generations: 1 });
});

test("a model removed during synthesis cancels once and waits for explicit installation", async ({ page }) => {
  await open(page, "generating");
  await page.getByRole("button", { name: "Create audio" }).click();
  await expect.poll(() => counters(page)).toMatchObject({ generations: 1 });
  await page.evaluate(() => { localStorage.mode = "missing"; window.dispatchEvent(new Event("focus")); });
  await expect(page.getByRole("button", { name: "Download voice model" })).toBeVisible();
  await expect.poll(() => page.evaluate(() => localStorage.aborts)).toBe("1");
  expect(await counters(page)).toMatchObject({ installs: 0, generations: 1 });
});

test("voice settings recover from a temporary state error without installing", async ({ page }) => {
  await open(page, "broken");
  await page.route("**/api/settings/voice", route => route.fulfill({ json: { accountId: "user-1", preference: null } }));
  await page.goto("/settings");
  const section = page.locator(".speech-card");
  const retry = section.getByRole("button", { name: "Retry" });
  await expect(retry).toBeVisible();
  await page.evaluate(() => { localStorage.mode = "missing"; });
  await retry.click();
  await expect(section.getByRole("button", { name: /Download model/ })).toBeVisible();
  expect(await counters(page)).toMatchObject({ generations: 0, installs: 0 });
});

function cachedTimes(page: Page) {
  return page.evaluate(() => new Promise<number[]>((resolve, reject) => {
    const open = indexedDB.open("unmumble-chat-audio");
    open.onerror = () => reject(open.error);
    open.onsuccess = () => {
      const request = open.result.transaction("meta").objectStore("meta").getAll();
      open.result.close();
      request.onsuccess = () => resolve(request.result.map(row => row.played));
      request.onerror = () => reject(request.error);
    };
  }));
}

test("long chats load only nearby clips and count playback only when heard", async ({ page }) => {
  await page.addInitScript(() => {
    sessionStorage.clipReads = "0";
    const get = IDBObjectStore.prototype.get;
    IDBObjectStore.prototype.get = function(key) {
      if (this.name === "audio") sessionStorage.clipReads = String(Number(sessionStorage.clipReads) + 1);
      return get.call(this, key);
    };
  });
  const reads = () => page.evaluate(() => Number(sessionStorage.clipReads));
  await open(page, "ready", 40);
  const cards = page.getByRole("region", { name: "Listening passage" });
  const middle = cards.nth(19);
  const last = cards.last();
  for (const card of [middle, last]) {
    await card.getByRole("button", { name: "Create audio" }).click();
    await expectIdlePlayer(card, 1);
  }
  await expect.poll(() => cachedTimes(page)).toHaveLength(2);
  const times = await cachedTimes(page);
  await page.reload();
  await expectIdlePlayer(last, 1);
  expect(await reads()).toBe(1);
  await page.locator(".ai-chat-composer textarea").first().fill("Another story");
  await middle.scrollIntoViewIfNeeded();
  await expectIdlePlayer(middle, 1);
  await last.scrollIntoViewIfNeeded();
  await expectIdlePlayer(last, 1);
  expect(await reads()).toBe(2);
  expect(await cachedTimes(page)).toEqual(times);
  await last.locator("audio[controls]").press("Space");
  await checkPassagePlayback(last);
  await expect.poll(async () => Math.max(...await cachedTimes(page))).toBeGreaterThan(Math.max(...times));
  expect(await reads()).toBe(2);
  expect(await counters(page)).toMatchObject({ generations: 2, installs: 0 });
});

async function removeClipsInOtherTab(page: Page) {
  const other = await page.context().newPage();
  await other.route("**/empty", route => route.fulfill({ contentType: "text/html", body: "other tab" }));
  await other.goto("/empty");
  await other.evaluate(() => new Promise<void>(resolve => {
    const open = indexedDB.open("unmumble-chat-audio");
    open.onsuccess = () => {
      const tx = open.result.transaction("audio", "readwrite");
      tx.objectStore("audio").clear();
      open.result.close();
      tx.oncomplete = () => resolve();
    };
  }));
}

for (const trigger of ["focus", "read failure", "transaction failure"]) {
  test("a cached clip lost in another tab returns to download on " + trigger, async ({ page }) => {
    // Keep the clip out of view until after the storage failure for lazy reads.
    const visible = trigger === "focus";
    await open(page, "ready", visible ? 1 : 40);
    const card = page.locator(".speech-card").nth(visible ? 0 : 19);
    await card.getByRole("button", { name: "Create audio" }).click();
    await expect.poll(() => cachedTimes(page)).toHaveLength(1);
    await page.evaluate(() => { localStorage.mode = "missing"; });
    await page.reload();
    await expect(card).toHaveAccessibleName("Listening passage");
    if (visible) await expectIdlePlayer(card, 1);
    await removeClipsInOtherTab(page);
    if (visible) await page.evaluate(() => window.dispatchEvent(new Event("focus")));
    else {
      await page.evaluate(mode => {
        if (mode === "read failure") localStorage.denyStorage = "yes";
        else {
          const transaction = IDBDatabase.prototype.transaction;
          IDBDatabase.prototype.transaction = function(...args) {
            if (this.name === "unmumble-chat-audio") throw new DOMException("Closed", "InvalidStateError");
            return transaction.apply(this, args);
          };
        }
      }, trigger);
      await card.scrollIntoViewIfNeeded();
    }
    await expect(card.getByRole("button", { name: "Download voice model" })).toBeVisible();
    await expect(card.locator("audio[controls]")).toHaveCount(0);
    expect(await counters(page)).toMatchObject({ installs: 0, generations: 1 });
  });
}

for (const state of ["known", "pending", "pending and a later cache clear"]) {
  test("an undecodable cached clip allows manual recreation with model state " + state, async ({ page }) => {
    await page.addInitScript(() => {
      const put = IDBObjectStore.prototype.put;
      IDBObjectStore.prototype.put = function(value, key) {
        if (this.name === "audio" && value instanceof Blob && !localStorage.corrupted) {
          localStorage.corrupted = "yes";
          value = new Blob([new Uint8Array(value.size)], { type: value.type });
        }
        return put.call(this, value, key);
      };
      window.addEventListener("error", event => {
        if (event.target instanceof HTMLAudioElement) sessionStorage.failedClip = "yes";
      }, true);
    });
    const slow = state !== "known";
    await open(page, "ready", slow ? 1 : 40);
    const cards = page.getByRole("region", { name: "Listening passage" });
    const card = cards.nth(slow ? 0 : 19);
    const create = card.getByRole("button", { name: "Create audio" });
    await create.click();
    await expect.poll(() => cachedTimes(page)).toHaveLength(1);
    const model = Promise.withResolvers<void>();
    if (slow) await page.route("**/lib/kokoro/index.ts*", async route => {
      await model.promise;
      return route.fallback();
    }, { times: 1 });
    try {
      await page.reload({ waitUntil: "domcontentloaded" });
      if (!slow) {
        // Wait for the model before scrolling to the saved clip.
        await expect(cards.last().getByRole("button", { name: "Create audio" })).toBeVisible();
        await card.scrollIntoViewIfNeeded();
      }
      await expect.poll(() => page.evaluate(() => sessionStorage.failedClip)).toBe("yes");
    } finally { model.resolve(); }
    await expect(create).toBeEnabled();
    await expect(card.getByRole("alert")).toBeVisible();
    await expect(card.locator("audio[controls]")).toBeHidden();
    if (state === "pending and a later cache clear") {
      await removeClipsInOtherTab(page);
      await page.evaluate(() => window.dispatchEvent(new Event("focus")));
      await expect(card.getByRole("alert")).toBeHidden();
      await expect(create).toBeEnabled();
    }
    expect(await counters(page)).toMatchObject({ generations: 1, installs: 0 });
    await create.click();
    await expectIdlePlayer(card, 1);
    await expect(card.getByRole("alert")).toBeHidden();
    expect(await counters(page)).toMatchObject({ generations: 2, installs: 0 });
  });
}

test("competing install clicks share one download and never repeat on remount", async ({ page }) => {
  await open(page, "missing", 2);
  const installs = page.getByRole("button", { name: "Download voice model" });
  await expect(installs).toHaveCount(2);
  await installs.evaluateAll((buttons: HTMLButtonElement[]) => {
    buttons[0].click();
    buttons[1].click();
  });
  const cards = page.getByRole("region", { name: "Listening passage" });
  await expect(cards.first().locator("audio[controls]")).toBeVisible();
  await expect(cards.last().getByRole("button", { name: "Create audio" })).toBeVisible();
  expect(await counters(page)).toMatchObject({ installs: 1, generations: 1 });
  await page.reload();
  await expect(cards).toHaveCount(2);
  await expect(cards.last().getByRole("button", { name: "Create audio" })).toBeVisible();
  expect(await counters(page)).toMatchObject({ installs: 1, generations: 1 });
});

test("an aborted clip write remains playable and leaves no partial entry after reload", async ({ page }) => {
  await page.addInitScript(() => {
    const original = IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.put = function(value, key) {
      const request = original.call(this, value, key);
      if (this.name === "audio" && this.transaction.db.name === "unmumble-chat-audio") {
        this.transaction.abort();
        localStorage.failedWrite = "yes";
      }
      return request;
    };
  });
  await open(page, "ready");
  const create = page.getByRole("button", { name: "Create audio" });
  await create.click();
  await expect.poll(() => page.evaluate(() => localStorage.failedWrite)).toBe("yes");
  await page.locator("audio[controls]").evaluate((el: HTMLAudioElement) => el.play());
  await checkPassagePlayback(page.getByRole("region", { name: "Listening passage" }));
  await page.reload();
  await expect(create).toBeVisible();
  expect(await counters(page)).toMatchObject({ generations: 1 });
});
