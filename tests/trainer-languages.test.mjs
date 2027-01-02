import assert from "node:assert/strict";
import test from "node:test";
import { caption, createTrainer, nextTurn, observeVideo } from "./helpers/trainer-harness.mjs";
import { languageCodes } from "../lib/learning-language.ts";
import { buildFullVideoTrainerUrl } from "../lib/youglish-full-video.ts";

const clip = "w66ecIT-Xkk";
const origin = "https://listen-to-learn.test";
const user = { id: "reader" };

async function germanTrainer(t, path, setup) {
  const calls = [];
  const trainer = await createTrainer({
    url: origin + path,
    study: "de",
    beforeStart(window) {
      setup?.(window);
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

test("every signed-in trainer has a single Settings link in the header", async t => {
  for (const study of languageCodes) {
    const trainer = await createTrainer({
      study, url: origin + "/trainer?phrase=Gift",
      fetchImpl: async () => Response.json({ user, videos: [], phrases: [], examples: [] }),
    });
    t.after(trainer.close);
    const header = trainer.document.querySelector("header");
    assert.equal(header.querySelector("#trainerProgress").hidden, false);
    assert.equal(header.querySelectorAll('a[href="/settings"]').length, 1);
    assert.ok(header.querySelector('.site-primary-link[href="/settings"]'));
  }
});

test("German trainer keeps accents, captions, translation, history, and examples in the active course", async t => {
  const trainer = await germanTrainer(t, "/trainer?phrase=Grüße&accent=uk");
  const { calls, controls, document, widgetCalls } = trainer;
  assert.deepEqual(widgetCalls.fetch, [['"Grüße"', "german"]]);
  assert.equal(controls.captionText.lang, "de");
  assert.equal(new URL(trainer.location()).searchParams.get("study"), "de");
  assert.equal(document.querySelector('.site-primary-link[href="/library"]'), null);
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

test("German caption pronunciation works before voices load and refreshes the list on the next tap", async t => {
  const voices = [{ name: "Samantha", lang: "en-US", default: true }];
  const spoken = [];
  const trainer = await germanTrainer(t, "/trainer?phrase=überraschen", window => {
    window.SpeechSynthesisUtterance = class {
      constructor(text) { this.text = text; }
    };
    window.speechSynthesis = { getVoices: () => voices, speak: item => spoken.push(item), cancel() {} };
  });
  const button = trainer.document.getElementById("speakTranslationBtn");
  assert.equal(button.hidden, false);
  observeVideo(trainer, clip, [caption("match", 15, "[[[überraschen]]]", clip)]);
  trainer.controls.captionText.querySelector(".caption-word").click();
  await nextTurn();
  button.click();
  assert.equal(spoken[0].text, "überraschen");
  assert.equal(spoken[0].lang, "de-DE");
  assert.equal(spoken[0].voice, undefined);
  spoken[0].onend();
  assert.equal(button.getAttribute("aria-pressed"), "false");
  voices.push({ name: "Anna", lang: "de_DE", localService: true });
  button.click();
  assert.equal(spoken[1].voice, voices[1]);
  assert.equal(spoken[1].lang, "de-DE");
  spoken[1].onstart();
  spoken[1].onend();
  const writes = trainer.calls.filter(c => c.url.pathname === "/api/progress/playback");
  assert.equal(writes.length, 1);
  assert.equal(writes[0].url.searchParams.get("study"), "de");
  assert.deepEqual(trainer.scriptErrors, []);
});

test("legacy YouGlish German captions keep their match through translation, saving and navigation", async t => {
  const trainer = await germanTrainer(t, "/trainer?phrase=überraschen");
  const { calls, controls, events } = trainer;
  const match = {
    id: "match", current_time: 15, video: clip,
    caption: "dein%20partner%20oder%20einer%20partnerin%20vielleicht%20auch%20gerade%20%5B%5B%5B%FCberraschen%5D%5D%5D%20und",
  };
  const line = "dein partner oder einer partnerin vielleicht auch gerade überraschen und";
  observeVideo(trainer, clip, [match]);
  assert.equal(controls.captionText.textContent, line);
  const word = controls.captionText.querySelector("mark .query-word");
  assert.equal(word.textContent, "überraschen");
  word.click();
  await nextTurn();
  const translation = calls.find(c => c.url.pathname === "/api/translate");
  assert.deepEqual(translation.body, { text: "überraschen", context: line });
  trainer.document.getElementById("translationAddBtn").click();
  await nextTurn();
  const card = calls.find(c => c.url.pathname === "/api/phrases" && c.body);
  assert.equal(card.body.text, "überraschen");
  assert.equal(card.body.context, line);
  controls.watchFullVideo.click();
  await nextTurn();
  const saved = calls.find(c => c.url.pathname === "/api/videos" && c.body);
  assert.equal(saved.body.restoreQuery, "überraschen");
  assert.equal(saved.body.originCaption, line);
  assert.equal(saved.body.progress.captionText, line);

  events.onCaptionChange(caption("next", 18, "Später.", clip));
  assert.equal(controls.previous.disabled, false);
  controls.previous.click();
  events.onCaptionChange(match);
  assert.equal(controls.captionText.textContent, line);
  assert.equal(controls.captionText.querySelector("mark").textContent, "überraschen");
  assert.equal(controls.next.disabled, false);
  assert.deepEqual(trainer.scriptErrors, []);
});

test("YouGlish decodes UTF-8 and legacy code units once, preserving literal percent signs", async t => {
  const trainer = await createTrainer();
  t.after(trainer.close);
  const lines = [
    ["It%27s+100%25+%5B%5B%5Bclear%5D%5D%5D", "It's 100% clear"],
    ["100% sure %20%ZZ", "100% sure  %ZZ"],
    ["%C3%BC%20%F0%9F%98%80", "ü 😀"],
    ["%FC%20%C3%BC%20%u00FC%20%uD83D%uDE00%20%2520", "ü ü ü 😀 %20"],
  ];
  for (const [index, [raw, expected]] of lines.entries()) {
    trainer.events.onCaptionChange({ id: String(index), current_time: 10 + index, caption: raw });
    assert.equal(trainer.controls.captionText.textContent, expected);
  }
  assert.deepEqual(trainer.scriptErrors, []);
});
