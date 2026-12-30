import assert from "node:assert/strict";
import test from "node:test";
import { chatPractice } from "../lib/progress/chat.ts";

const cards = (...words) => words.map(text => ({ text }));
const message = (content, clientMessageId = "typed") => ({ content, clientMessageId });

test("chat practice counts whole words and phrases with mixed dictation across both speech engines", () => {
  const saved = cards("don't", "DON’T", "well-known", "book", "leave", "take off");
  const turns = [
    message("Book BOOK, don’t leave!"),
    message("‘Don’t’ take off.", "spoken:1"),
    message("It's well‑known. Don't go!", "dictation:1"),
  ];
  assert.deepEqual(chatPractice(saved, turns), { words: 5, withVoice: 3 });
});

test("overlapping dictionary entries count once each, including shared prefixes and spelling variants", () => {
  const saved = cards("figure", "figure out", "Figure  Out", "figure out why", "out why", "don't go");
  const turns = [
    message("I can figure out why. Figure out why!"),
    message("FIGURE\tout, don’t go.", "spoken:2"),
  ];
  assert.deepEqual(chatPractice(saved, turns), { words: 5, withVoice: 3 });
});

test("phrases never bridge messages, punctuation, links or unrelated words", () => {
  const saved = cards("take off", "figure out");
  const turns = [
    message("take"), message("off"),
    message("Take. Off we go! Take it off. Take-off, mistake off, take office."),
    message("Figure, out. Re-figure out. Figure https://example.com out."),
    message("Take me@example.org off. Figure outé. Figure out-look.", "dictation:1"),
  ];
  assert.deepEqual(chatPractice(saved, turns), { words: 0, withVoice: 0 });
});

test("chat practice skips partial tokens, URLs, email addresses and other scripts", () => {
  const saved = cards("cat", "go", "can", "book", "take off", "élan", "друг");
  const turns = [
    message("scatter, cat2, my_cat, caté, catж, can't, re-book, take, élan, друг"),
    message("cat@example.org https://example.com/go?can=book www.cat.io/book go.org/cat", "spoken:2"),
  ];
  assert.deepEqual(chatPractice(saved, turns), { words: 0, withVoice: 0 });
  assert.deepEqual(chatPractice([], turns), { words: 0, withVoice: 0 });
  assert.deepEqual(chatPractice(saved, []), { words: 0, withVoice: 0 });
});
