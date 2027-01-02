import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";

const trainer = readFileSync(new URL("../public/trainer.html", import.meta.url), "utf8");
test("Tatoeba searches the public endpoint directly and plays the matching audio file", async () => {
  const labels = trainer.slice(trainer.indexOf("function uiText("), trainer.indexOf("const initialViewerParams"));
  const source = labels + trainer.slice(trainer.indexOf("function loadTatoebaTrack("), trainer.indexOf("function ensureYouglishApi("));
  const el = new Proxy({}, { get: (target, key) => target[key] ??= {
    pause() {}, load() {}, removeAttribute() {}, classList: { remove() {} },
  } });
  let requested;
  const timers = new Map();
  const context = {
    window: {}, course: { tatoeba: "eng" }, URL, URLSearchParams, AbortController, DOMException, el,
    setTimeout(callback, ms) { timers.set(ms, callback); return ms; },
    clearTimeout(id) { timers.delete(id); },
    tatoebaAbortController: null, tatoebaRequest: 0, state: { source: "tatoeba", speed: 1 },
    currentQueryOverride: "", VIEWER_PHRASE: "tell him", orderProviderItems: (items) => items,
    updateTatoebaProgress() {}, playEnterAnimation() {}, resetCaptionHistory() {},
    markQueryInSentence: (text) => text, renderCaption() {}, hideTranslation() {}, hideNoResults() {},
    examplesForCurrentSource: () => [], usingSavedExamples: () => false, renderExampleTools() {},
    showNoResults() {}, playTatoeba() {}, showWidgetError: (message) => assert.fail(message),
    fetch: async (url, { signal }) => {
      // The public search can take over 30 seconds even for a short phrase.
      for (const [ms, callback] of timers) if (ms <= 33_000) callback();
      assert.equal(signal.aborted, false);
      assert.match(el.status.textContent, /still searching/i);
      assert.match(el.captionText.textContent, /still searching/i);
      requested = new URL(url, "https://unmumble.online");
      return Response.json({ data: [
        { id: 1, text: "No audio", audios: [] },
        { id: 2, text: "We'll tell him.", audios: [{ id: 773527, author: "CK", license: "CC BY" }],
          translations: [{ lang: "rus", text: "Мы скажем ему." }] },
      ] });
    },
  };
  await vm.runInNewContext(source + '\nfetchTatoeba("tell him & more")', context);
  assert.equal(timers.size, 0);
  assert.equal(requested.origin + requested.pathname, "https://api.tatoeba.org/v1/sentences");
  assert.equal(requested.searchParams.get("lang"), "eng");
  assert.equal(requested.searchParams.get("q"), "tell him & more");
  assert.equal(requested.searchParams.get("sort"), "relevance");
  assert.equal(requested.searchParams.get("has_audio"), "yes");
  assert.equal(el.tatoebaAudio.src, "https://api.tatoeba.org/v1/audios/773527/file");
  assert.equal(context.tatoebaTracks[0].translation, "Мы скажем ему.");
  assert.match(el.tatoebaAttribution.textContent, /CK.*CC BY/);
});
