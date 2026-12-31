import assert from "node:assert/strict";
import test from "node:test";
import { cardMove } from "../app/components/workspace/card-move.ts";

const original = Object.freeze({ id: "p", status: "learnt", updated_at: "old", text: "run", translation: "" });
const predicted = { ...original, status: "learning_now", updated_at: "predicted" };

test("a move failure rolls back only the predicted queue and timestamp", () => {
  const move = cardMove(original, "learning_now", "predicted");
  assert.deepEqual(move.apply([original]), [predicted]);
  const edited = { ...predicted, text: "running", translation: "бег" };
  assert.deepEqual(move.rollback([edited]), [{ ...original, text: edited.text, translation: edited.translation }]);
  assert.deepEqual(move.confirm({ updated_at: "saved", translation: "бежать" })([edited]), [
    { ...edited, updated_at: "saved" },
  ]);
  assert.deepEqual(move.confirm({ updated_at: "saved", translation: "бежать" })([predicted]), [
    { ...predicted, updated_at: "saved", translation: "бежать" },
  ]);
});

test("old moves cannot overwrite a later queue, list revision, or removal", () => {
  const move = cardMove(original, "learning_now", "predicted");
  const later = [{ ...predicted, updated_at: "newer" }, { ...predicted, id: "other" }];
  for (const rows of [later, [{ ...predicted, status: "to_learn" }], []]) {
    assert.deepEqual(move.rollback(rows), rows);
    assert.deepEqual(move.confirm({ updated_at: "saved" })(rows), rows);
  }
  assert.deepEqual(move.apply(later), later);
});
