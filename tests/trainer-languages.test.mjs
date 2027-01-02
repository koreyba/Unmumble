import assert from "node:assert/strict";
import test from "node:test";
import { caption, createTrainer, nextTurn, observeVideo } from "./helpers/trainer-harness.mjs";
import { buildFullVideoTrainerUrl } from "../lib/youglish-full-video.ts";

const clip = "w66ecIT-Xkk";
const origin = "https://listen-to-learn.test";
const user = { id: "reader" };

async function germanTrainer(t, path) {
  const calls = [];
  const trainer = await createTrainer({
    url: origin + path,
    study: "de",
    beforeStart(window) {
      window.localStorage.setItem("unmumble-trainer-v1:reader", JSON.stringify({ accent: "uk", source: "tatoeba" }));
      window.localStorage.setItem("unmumble-youtube-progress-v1:reader", "English resume");
    },
    fetchImpl: async (path, init) => {
      const url = new URL(path, origin);
      calls.push({ url, body: init?.body && JSON.parse(init.body) });
      if (url.pathname === "/api/session") return Response.json({ user });
      if (url.pathname === "/api/translate") return Response.json({ translation: "приветствие" });
      if (url.hostname === "api.tatoeba.org") {
        return Response.json({ data: [{ id: 8, text: "Grüße aus Köln!", audios: [{ id: 7 }] }] });
      }
      return Response.json({ user, videos: [], phrases: [], examples: [] });
    },
  });
  t.after(trainer.close);
  return { ...trainer, calls };
}

test("German trainer keeps accents, captions, translation, history, and examples in the active course", async t => {
  const trainer = await germanTrainer(t, "/trainer?phrase=Grüße&accent=uk");
  const { calls, controls, document, widgetCalls } = trainer;
  assert.deepEqual(widgetCalls.fetch, [['"Grüße"', "german"]]);
  assert.equal(controls.captionText.lang, "de");
  assert.equal(new URL(trainer.location()).searchParams.get("study"), "de");
  assert.equal(document.querySelector('.site-primary-link[href="/library"]'), null);
  assert.equal(document.getElementById("trainerStudy").textContent, "DE");
  assert.equal(document.getElementById("trainerStudy").hidden, false);
  assert.equal(document.getElementById("accentControl").hidden, true);
  assert.equal(document.getElementById("speakTranslationBtn").hidden, true);
  const local = document.defaultView.localStorage;
  assert.equal(JSON.parse(local.getItem("unmumble-trainer-v1:reader:de")).accent, "");
  assert.equal(JSON.parse(local.getItem("unmumble-trainer-v1:reader")).accent, "uk");
  assert.equal(calls.find(c => c.url.pathname === "/api/phrases").url.searchParams.get("text"), "Grüße");
  assert.equal(calls.find(c => c.url.pathname === "/api/videos").url.searchParams.get("fields"), "id");
  observeVideo(trainer, clip, [caption("match", 15, "[[[Grüße]]] aus Köln!", clip)]);
  controls.watchFullVideo.click();
  await nextTurn();
  const video = calls.find(c => c.url.pathname === "/api/videos" && c.body);
  assert.equal(video.body.language, "german");
  assert.equal(video.body.accent, "");
  assert.equal(local.getItem("unmumble-youtube-progress-v1:reader"), "English resume");
  assert.ok(JSON.parse(local.getItem("unmumble-youtube-progress-v1:reader:de")).videos[clip]);
  assert.equal(local.getItem("listen-to-learn-youtube-progress-v1"), null);
  controls.captionText.querySelector(".caption-word").click();
  await nextTurn();
  assert.equal(calls.find(c => c.url.pathname === "/api/translate").body.text, "Grüße");
  controls.source("tatoeba").click();
  await nextTurn();
  const audio = calls.find(c => c.url.hostname === "api.tatoeba.org").url;
  assert.equal(audio.searchParams.get("lang"), "deu");
  assert.equal(audio.searchParams.has("study"), false);
  assert.equal(controls.captionText.textContent, "Grüße aus Köln!");
  for (const { url } of calls) {
    if (url.origin === origin && url.pathname !== "/api/session") assert.equal(url.searchParams.get("study"), "de");
  }
  assert.deepEqual(trainer.scriptErrors, []);
});

test("restoring a German full video uses the German widget without a stale English accent", async t => {
  const path = buildFullVideoTrainerUrl({
    videoId: clip, originQuery: "Grüße", restoreQuery: "Grüße", restoreAnchorTime: 15,
    language: "german", accent: "uk",
  });
  assert.equal(new URL(path, origin).searchParams.has("accent"), false);
  assert.equal(new URL(path, origin).searchParams.get("study"), "de");
  const trainer = await germanTrainer(t, path + "&accent=us");
  assert.deepEqual(trainer.widgetCalls.fetch, [[`Grüße #${clip}`, "german"]]);
  assert.deepEqual(trainer.scriptErrors, []);
});

test("searching again keeps the course from a shared link, including after a refresh", async t => {
  const trainer = await createTrainer({
    url: origin + "/trainer?phrase=Hallo&study=de",
    study: "en",
    fetchImpl: async () => Response.json({ user, videos: [], phrases: [], examples: [] }),
  });
  t.after(trainer.close);
  const { document } = trainer;
  document.getElementById("viewerQuery").value = "Tschüss";
  document.getElementById("viewerSearch").requestSubmit();
  await nextTurn();
  const url = new URL(trainer.location());
  assert.equal(url.searchParams.get("phrase"), "Tschüss");
  assert.equal(url.searchParams.get("study"), "de");
  assert.equal(document.defaultView.localStorage.getItem("unmumble.study"), "en");
  assert.deepEqual(trainer.widgetCalls.fetch.at(-1), ['"Tschüss"', "german"]);
});
