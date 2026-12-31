import assert from "node:assert/strict";
import test from "node:test";
import { pendingSave } from "../lib/pending-save.ts";
import { caption, createTrainer, nextTurn, observeVideo } from "./helpers/trainer-harness.mjs";

const origin = "https://listen-to-learn.test/trainer";
const video = "abcdefghijk";
const json = data => ({ ok: true, json: async () => data });
const account = { user: { id: "reader@home" }, phrases: [], videos: [] };

test("old guest data resolves one active card matching all the translation alternatives", async t => {
  const saved = [
    { id: "pick", translation: "путь, дорога", status: "pick" },
    { id: "first", translation: "путь" },
    { id: "second", translation: "дорога" },
    { id: "broader", translation: "дорога, путь, маршрут" },
    { id: "exact", translation: "Дорога, путь" },
  ].map(item => ({ text: "road", ...item }));
  const payload = JSON.stringify({ customPhrases: saved });
  const trainer = await createTrainer({
    url: origin + "?phrase=road&phraseId=pick",
    beforeStart(window) { window.localStorage.setItem("listen-to-learn-guest-library-v1", payload); },
  });
  t.after(trainer.close);
  assert.equal(new URL(trainer.location()).searchParams.get("phraseId"), "exact");
  assert.equal(trainer.document.defaultView.localStorage.getItem("unmumble-guest-library-v1"), payload);
});

test("guest sign-in creates a ten-minute draft only on confirmation and never sends account writes", async t => {
  const calls = [];
  const trainer = await createTrainer({
    url: origin + "?phrase=fresh", virtualTimers: true,
    fetchImpl: async (url, init) => { calls.push([url, init?.method]); return json({}); },
  });
  t.after(trainer.close);
  observeVideo(trainer, video, [caption("one", 10, "A [[[fresh]]] start.")]);
  trainer.document.getElementById("saveExampleBtn").click();
  assert.equal(trainer.pendingSave(), null);
  trainer.tick(3_000);
  trainer.confirmSignIn();
  const draft = trainer.pendingSave();
  const win = trainer.document.defaultView;
  assert.equal(draft.expires - win.Date.now(), 600_000);
  assert.equal(draft.destination, "/practice");
  assert.equal(draft.example.externalId, video);
  assert.equal(draft.payload.text, "fresh");
  const url = new URL(trainer.document.getElementById("continueSignIn").href);
  assert.equal(url.searchParams.get("returnTo"), "/practice?save=" + draft.id);
  win.history.replaceState(null, "", url.searchParams.get("returnTo"));
  for (const [name, value] of Object.entries({ window: win, sessionStorage: win.sessionStorage, location: win.location })) {
    const original = Object.getOwnPropertyDescriptor(globalThis, name);
    Object.defineProperty(globalThis, name, { value, configurable: true });
    t.after(() => original ? Object.defineProperty(globalThis, name, original) : delete globalThis[name]);
  }
  assert.equal(pendingSave("/practice", false).save.id, draft.id);
  assert.deepEqual(pendingSave("/practice", true).save, draft);
  win.history.replaceState(null, "", url.searchParams.get("returnTo"));
  assert.deepEqual(pendingSave("/practice", true), { save: null, unavailable: true });
  assert.deepEqual(calls.filter(([path, method]) => method === "POST" || path.startsWith("/api/phrases")), []);
});

test("storage failure leaves guest sign-in available without persisting selected words", async t => {
  const trainer = await createTrainer({
    url: origin + "?phrase=fresh",
    beforeStart(window) {
      window.Storage.prototype.setItem = () => { throw new Error("storage disabled"); };
    },
  });
  t.after(trainer.close);
  trainer.document.getElementById("addViewerPhraseBtn").click();
  trainer.confirmSignIn();
  assert.equal(trainer.pendingSave(), null);
  assert.doesNotMatch(trainer.document.getElementById("continueSignIn").href, /fresh/);
  assert.deepEqual(trainer.scriptErrors, []);
});

test("a late translation and a late save cannot repaint a new selection", async t => {
  const translations = [];
  const saves = [];
  const trainer = await createTrainer({
    fetchImpl: async (path, init) => {
      const queue = path === "/api/translate" ? translations
        : path === "/api/phrases" && init?.method === "POST" ? saves : null;
      if (!queue) return json(account);
      const pending = Promise.withResolvers();
      queue.push({ ...pending, signal: init.signal, body: JSON.parse(init.body) });
      return pending.promise;
    },
  });
  t.after(trainer.close);
  observeVideo(trainer, video, [caption("one", 10, "open a window")]);
  const words = trainer.controls.captionText.querySelectorAll(".caption-word");
  const input = trainer.document.getElementById("translationInput");
  const add = trainer.document.getElementById("translationAddBtn");
  words[0].click();
  words[2].click();
  assert.equal(translations[0].signal.aborted, true);
  translations[1].resolve(json({ translation: "окно" }));
  translations[0].resolve(json({ translation: "открыть" }));
  await nextTurn();
  assert.equal(input.value, "окно");
  add.click();
  assert.deepEqual(saves[0].body, { text: "window", context: "open a window", translation: "окно" });
  words[0].click();
  translations[2].resolve(json({ translation: "открывать" }));
  saves[0].resolve(json({ id: "added" }));
  await nextTurn();
  assert.equal(input.value, "открывать");
  assert.equal(add.disabled, false);
  assert.equal(add.classList.contains("saved"), false);
  words[2].click();
  await nextTurn();
  assert.equal(input.value, "окно");
  assert.equal(translations.length, 3);
  assert.deepEqual(trainer.scriptErrors, []);
});

test("repeat timers respect the real tail and cancel stale work when the video changes", async t => {
  const trainer = await createTrainer({ virtualTimers: true });
  t.after(trainer.close);
  observeVideo(trainer, video, [caption("one", 30, "first"), caption("two", 34, "second")]);
  trainer.controls.repeat.click();
  const start = trainer.widgetCalls.commands.length;
  trainer.events.onCaptionConsumed({ id: "two" });
  trainer.events.onCaptionChange(caption("three", 39, "next"));
  trainer.tick(249);
  assert.equal(trainer.widgetCalls.commands.length, start);
  trainer.tick(1);
  assert.deepEqual(trainer.widgetCalls.commands.slice(start).map(c => [c.command, c.delta.toFixed(2)]), [["move", "-5.65"]]);
  trainer.events.onCaptionChange(caption("two", 34, "second"));
  trainer.events.onCaptionConsumed({ id: "two" });
  trainer.events.onCaptionChange(caption("three", 39, "next"));
  observeVideo(trainer, "other-video", [caption("two", 5, "unrelated")]);
  trainer.tick(10_500);
  assert.equal(trainer.widgetCalls.move.length, 1);
  assert.equal(trainer.controls.captionText.textContent, "unrelated");
});

test("a legacy base card keeps its ID and updates when another tab edits storage", async t => {
  const key = "unmumble-guest-library-v1";
  const trainer = await createTrainer({
    url: origin + "?phrase=you+know+what+I+mean&phraseId=preset-1",
    beforeStart(window) {
      window.localStorage.setItem(key, JSON.stringify({ statuses: { "base-1": "learning_now" } }));
    },
  });
  t.after(trainer.close);
  const win = trainer.document.defaultView;
  const button = trainer.document.getElementById("addViewerPhraseBtn");
  assert.equal(new URL(trainer.location()).searchParams.get("phraseId"), "base-1");
  assert.equal(button.disabled, true);
  win.localStorage.removeItem(key);
  win.dispatchEvent(new win.StorageEvent("storage", { key }));
  assert.equal(button.disabled, false);
  assert.deepEqual(trainer.scriptErrors, []);
});

test("the first untimed caption waits 20 seconds for Next and restores pause once", async t => {
  const trainer = await createTrainer({ virtualTimers: true });
  t.after(trainer.close);
  observeVideo(trainer, video, [caption("a", undefined, "first"), caption("b", 603, "second")]);
  trainer.events.onPlayerStateChange({ state: 2 });
  trainer.controls.previous.click();
  trainer.events.onCaptionChange(caption("a", undefined, "first"));
  trainer.controls.next.click();
  const before = trainer.widgetCalls.pause;
  trainer.tick(19_999);
  assert.equal(trainer.widgetCalls.pause, before);
  trainer.tick(1);
  assert.equal(trainer.widgetCalls.pause, before + 1);
  trainer.tick(20_000);
  assert.equal(trainer.widgetCalls.pause, before + 1);
});

test("Trainer still reads saved guest videos with a zero anchor after migration", async t => {
  const trainer = await createTrainer({
    beforeStart(window) {
      window.localStorage.setItem("listen-to-learn-guest-library-v1", JSON.stringify({
        savedVideos: [{ id: "one", videoId: video, originQuery: "tell me", restoreQuery: "tell", restoreAnchorTime: 0 }],
      }));
    },
  });
  t.after(trainer.close);
  const { savedVideos } = trainer.document.defaultView.UnmumbleTrainer.loadGuestLibrary();
  assert.equal(savedVideos.length, 1);
  assert.equal(savedVideos[0].videoId, video);
  assert.equal(savedVideos[0].restoreAnchorTime, 0);
});
