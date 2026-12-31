import assert from "node:assert/strict";
import test from "node:test";
import { matchChatMessage, matchVocabulary } from "../lib/progress/chat.ts";

const cards = [
  "figure", "figure out", "Figure   Out", "figure out why", "out why", "don't go",
  "DON’T", "never", "well-known", "well‑known", "know", " KNOW ", "друг", "café",
  "take off", "take", "take-off", "off", "book", "news", "book_1", "cafe",
].map(text => ({ text }));

const cases = [
  ["Figure out why! Figure,out why.", ["figure", "figure out", "figure out why", "out why", "figure", "out why"]],
  ["Donʼt go! I know it’s well‐known.", ["don't", "don't go", "know", "well-known"]],
  ["Take\tOFF take‑off take\noff", ["take", "take off", "off", "take-off", "take", "take off", "off"]],
  ["take https://news.org/book off news@book.org", ["take", "off"]],
  ["друг BOOK_1 cafe\u0301 booké bookж re-book", []],
  ["", []],
];

test("single-turn vocabulary credit preserves ordered matches from the reusable history matcher", () => {
  const history = matchVocabulary(cards);
  for (const [content, expected] of cases) {
    assert.deepEqual([...history(content)], expected, content);
    assert.deepEqual([...matchChatMessage(cards, content)], expected, content);
  }
});

test("single-turn matches follow the current vocabulary with no state shared across sends", () => {
  const turn = "Don't go!";
  const saved = [{ text: "go" }];
  assert.deepEqual([...matchChatMessage(saved, turn)], ["go"]);
  saved[0].text = "don’t go";
  assert.deepEqual([...matchChatMessage(saved, turn)], ["don't go"]);
  assert.deepEqual([...matchChatMessage([], turn)], []);
});
