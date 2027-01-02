import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { runInNewContext } from "node:vm";

const shim = readFileSync(new URL("../native/android/pronunciation.js", import.meta.url), "utf8");

function androidSpeech(speak) {
  const window = { Capacitor: { Plugins: { Pronunciation: { speak } } } };
  window.top = window;
  runInNewContext(shim, { window, Event });
  return window;
}

test("Android exposes language support to OTA pages and forwards the locale of each utterance", async () => {
  const calls = [];
  const { SpeechSynthesisUtterance, speechSynthesis } = androidSpeech(async ({ text, lang }) => {
    calls.push([text, lang]);
  });
  assert.ok("lang" in SpeechSynthesisUtterance.prototype);
  for (const [text, lang] of [["überraschen", "de-DE"], ["Grüß Gott", "de-AT"], ["hello", "en-US"]]) {
    const phrase = new SpeechSynthesisUtterance(text);
    assert.equal(phrase.lang, "");
    phrase.lang = lang;
    await new Promise((resolve, reject) => {
      phrase.onend = resolve;
      phrase.onerror = reject;
      speechSynthesis.speak(phrase);
    });
  }
  assert.deepEqual(calls, [["überraschen", "de-DE"], ["Grüß Gott", "de-AT"], ["hello", "en-US"]]);
});

test("a missing German Android voice reports an error without retrying in English", async () => {
  const attempts = [];
  const { SpeechSynthesisUtterance, speechSynthesis } = androidSpeech(async ({ lang }) => {
    attempts.push(lang);
    throw new Error("No matching voice");
  });
  const phrase = new SpeechSynthesisUtterance("überraschen");
  phrase.lang = "de-DE";
  await new Promise((resolve, reject) => {
    phrase.onend = reject;
    phrase.onerror = resolve;
    speechSynthesis.speak(phrase);
  });
  assert.deepEqual(attempts, ["de-DE"]);
});

test("background cancellation is distinct from a heard phrase or a failed voice", async () => {
  const { SpeechSynthesisUtterance, speechSynthesis } = androidSpeech(async () => {
    throw Object.assign(new Error("Pronunciation canceled"), { code: "CANCELED" });
  });
  const phrase = new SpeechSynthesisUtterance("überraschen");
  phrase.lang = "de-DE";
  const event = await new Promise((resolve, reject) => {
    phrase.onend = reject;
    phrase.onerror = resolve;
    speechSynthesis.speak(phrase);
  });
  assert.equal(event.error, "canceled");
});
