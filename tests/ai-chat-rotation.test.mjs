import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import test from "node:test";
import { chatActivities } from "../lib/ai-chat/activity/contract.ts";
import { matchCatalog } from "../lib/catalog-language.ts";
import { activityCopy, activityLabels } from "../lib/ai-chat/activity/copy.ts";
import { captionDelay, createActivityRotation, createPhraseQueue } from "../lib/ai-chat/activity/rotation.ts";

function draw(queue) {
  const next = queue.peek();
  assert.equal(queue.peek(), next);
  queue.markShown(next);
  queue.markShown(next);
  return next;
}

test("native language matches only shipped catalogs including regional and mixed-case tags", () => {
  const codes = ["ru", "uk", "en", "pt-BR"];
  for (const [tag, expected] of [["UK-UA", "uk"], ["EN_gb", "en"], ["pt", "pt-BR"], ["pt-BR", "pt-BR"],
    ["pt-pt", "pt-BR"], ["ja", undefined], ["../en", undefined]]) {
    assert.equal(matchCatalog(tag, codes), expected);
  }
});

test("all approved captions are distinct in every released language", async () => {
  const ids = chatActivities.flatMap(phase => activityCopy[phase]);
  assert.deepEqual(chatActivities.map(phase => activityCopy[phase].length), [15, 16, 19, 18, 17, 18]);
  assert.equal(new Set(ids).size, 103);
  const base = new URL("../locales/", import.meta.url);
  for (const file of await readdir(base)) {
    if (!file.endsWith(".json")) continue;
    const messages = JSON.parse(await readFile(new URL(file, base), "utf8"));
    const phrases = ids.map(key => messages[key]?.trim());
    assert.ok(phrases.every(Boolean), file);
    assert.equal(new Set(phrases).size, ids.length, file);
    for (const phase of chatActivities) assert.ok(messages[activityLabels[phase]]?.trim(), file + phase);
  }
});

test("each cycle is a permutation with no adjacent repeat, even for extreme random values", () => {
  for (const value of [0, 0.3, 0.5, 0.999999]) {
    for (const choices of [["a", "b"], ...Object.values(activityCopy)]) {
      const original = [...choices];
      const queue = createPhraseQueue(choices, () => value);
      let previous;
      for (let cycle = 0; cycle < 10; cycle++) {
        const batch = choices.map(() => draw(queue));
        assert.deepEqual(new Set(batch), new Set(original));
        assert.notEqual(batch[0], previous);
        previous = batch.at(-1);
      }
      assert.deepEqual(choices, original);
    }
  }
  const single = createPhraseQueue(["only"]);
  assert.deepEqual([draw(single), draw(single)], ["only", "only"]);
});

test("a pending action can replace a caption after two seconds, automatic rotation takes five", () => {
  for (const rotate of [true, false]) {
    assert.equal(captionDelay(0, true, rotate), 2000);
    assert.equal(captionDelay(1999.7, true, rotate), 1);
    assert.equal(captionDelay(2000, true, rotate), 0);
    assert.equal(captionDelay(4580, true, rotate), 0);
  }
  assert.equal(captionDelay(0, false, true), 5000);
  assert.equal(captionDelay(4999, false, true), 1);
  assert.equal(captionDelay(5000, false, true), 0);
  assert.equal(captionDelay(7000, false, true), 0);
  assert.equal(captionDelay(7000, false, false), null);
});

test("three turns continue independent queues across interruptions", () => {
  const rotation = createActivityRotation();
  const seen = new Map();
  for (const turn of [
    ["waiting", "waiting", "thinking", "writing"],
    ["waiting", "tool", "waiting", "exercise", "writing"],
    ["waiting", "tool", "waiting", "checking", "writing"],
  ]) {
    for (const phase of turn) {
      const caption = draw(rotation(phase));
      assert.ok(activityCopy[phase].includes(caption));
      assert.ok(!seen.has(caption));
      seen.set(caption, phase);
    }
  }
  assert.notEqual(rotation("waiting"), createActivityRotation()("waiting"));
});

test("each advance uses a constant amount of randomness regardless of list size", () => {
  for (const size of [2, 19, 10_000]) {
    let samples = 0;
    const queue = createPhraseQueue(Array.from({ length: size }, (_, i) => i), () => { samples++; return 0; });
    for (let i = 0; i < 100; i++) draw(queue);
    assert.equal(samples, 101);
  }
});
