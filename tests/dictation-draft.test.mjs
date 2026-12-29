import assert from "node:assert/strict";
import test from "node:test";
import { editDraft, trimDraft } from "../lib/dictation/draft.ts";

test("the selected range distinguishes repeated words and full replacements with matching edges", () => {
  const draft = { text: "yes yes", voice: [{ id: "dictation:a", start: 4, end: 7 }] };
  assert.deepEqual(editDraft(draft, "yes", { start: 0, end: 4 }), {
    text: "yes", voice: [{ id: "dictation:a", start: 0, end: 3 }],
  });
  assert.deepEqual(editDraft(draft, "yes", { start: 3, end: 7 }), { text: "yes" });
  assert.deepEqual(editDraft(draft, "yes thanks", { start: 0, end: 7 }), { text: "yes thanks" });
});

test("removing the dictated portion leaves an ordinary typed draft, including after a correction", () => {
  const draft = { text: "I said hello!", voice: [{ id: "dictation:a", start: 7, end: 12 }] };
  const edited = editDraft(draft, "I said heLLo!");
  assert.deepEqual(edited.voice, [
    { id: "dictation:a", start: 7, end: 9 },
    { id: "dictation:a", start: 11, end: 12 },
  ]);
  assert.deepEqual(editDraft(edited, "I said LL!"), { text: "I said LL!" });
  assert.deepEqual(editDraft(draft, "I said !"), { text: "I said !" });
  assert.deepEqual(editDraft(draft, ""), { text: "" });
  assert.deepEqual(editDraft(draft, "   "), { text: "   " });
});

test("prepending a prompt and trimming for recovery preserve the positions of multiple clips", () => {
  const draft = { text: "hi 🌎", voice: [
    { id: "dictation:a", start: 0, end: 2 },
    { id: "dictation:b", start: 3, end: 5 },
  ] };
  const prefixed = editDraft(draft, "  Prompt\nhi 🌎");
  const trimmed = trimDraft(editDraft(prefixed, prefixed.text + "  "));
  assert.deepEqual(trimmed, { text: "Prompt\nhi 🌎", voice: [
    { id: "dictation:a", start: 7, end: 9 },
    { id: "dictation:b", start: 10, end: 12 },
  ] });
  assert.deepEqual(editDraft(trimmed, "hi 🌎"), draft);
});
