import assert from "node:assert/strict";
import test from "node:test";
import { languageCodes, languages } from "../lib/learning-language.ts";
import { createPhraseSpeaker } from "../lib/phrase-speech.ts";

function installSpeech(t, voices = []) {
  const spoken = [];
  const host = {
    SpeechSynthesisUtterance: class {
      constructor(text) { this.text = text; }
    },
    navigator: { onLine: false },
    speechSynthesis: { getVoices: () => voices, speak: item => spoken.push(item), cancel() {} },
  };
  globalThis.window = host;
  t.after(() => { delete globalThis.window; });
  return { host, spoken };
}

test("every registered course uses the same pronunciation player and locale before voices load", t => {
  const { spoken } = installSpeech(t);
  for (const code of languageCodes) {
    const speaker = createPhraseSpeaker(code);
    const events = [];
    speaker.play("  a   b  ", { onHeard: () => events.push("heard"), onFinish: failed => events.push(failed) });
    const utterance = spoken.at(-1);
    assert.equal(utterance.text, "a b");
    assert.equal(utterance.lang, languages[code].pronunciation.locale);
    assert.equal(utterance.voice, undefined);
    utterance.onend();
    assert.deepEqual(events, ["heard", false]);
    assert.equal(speaker.playing, false);
  }
});

test("offline German skips remote and English voices and never credits canceled playback", t => {
  const anna = { lang: "de_DE", name: "Anna (German)", localService: true };
  const { spoken } = installSpeech(t, [
    { lang: "de-DE", name: "Google Deutsch", localService: false },
    { lang: "en-US", name: "Samantha", localService: true, default: true },
    anna,
  ]);
  const speaker = createPhraseSpeaker("de");
  const events = [];
  speaker.play("überraschen", { onHeard: () => events.push("heard"), onFinish: failed => events.push(failed) });
  assert.equal(spoken[0].voice, anna);
  assert.equal(spoken[0].lang, "de-DE");
  spoken[0].onerror({ error: "canceled" });
  spoken[0].onend();
  assert.deepEqual(events, [false]);
});

test("old Android bridges can speak only English until a locale-aware native update", t => {
  const { host } = installSpeech(t);
  host.Capacitor = { getPlatform: () => "android" };
  assert.ok(createPhraseSpeaker("en"));
  assert.equal(createPhraseSpeaker("de"), null);
  host.SpeechSynthesisUtterance.prototype.lang = "";
  assert.ok(createPhraseSpeaker("de"));
});
