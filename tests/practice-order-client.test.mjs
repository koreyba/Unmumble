import assert from "node:assert/strict";
import test from "node:test";
import { practiceReorder } from "../app/components/workspace/reorder.ts";

const first = { id: "p", status: "learnt", updated_at: "old", translation: "one" };
const second = { id: "q", status: "learnt", updated_at: "older", translation: "two" };
const updates = [{ id: "p", updated_at: "new" }, { id: "q", updated_at: "newer" }];

test("a failed reorder rolls back only its timestamp and preserves subsequent edits", () => {
  const change = practiceReorder([first, second], updates);
  const [a, b] = change.apply([first, second]);
  assert.equal(a.updated_at, "new");
  const later = { ...b, updated_at: "another move" };
  assert.deepEqual(change.rollback([{ ...a, translation: "edited" }, later]), [
    { ...first, translation: "edited" }, later,
  ]);
  const moved = { ...a, status: "to_learn" };
  assert.equal(change.rollback([moved])[0], moved);
});

test("a delayed confirmation preserves a newer position and sends the original times", async t => {
  const change = practiceReorder([first, second], updates);
  t.mock.method(globalThis, "fetch", async (_, init) => {
    assert.deepEqual(JSON.parse(init.body).reorders, [
      { ...updates[0], previous_updated_at: "old", status: "learnt" },
      { ...updates[1], previous_updated_at: "older", status: "learnt" },
    ]);
    return Response.json({ reorders: updates.map(item => ({ ...item, updated_at: "server" })) });
  });
  const confirm = await change.save(assert.fail);
  const [a, b] = change.apply([first, second]);
  const later = { ...a, updated_at: "latest" };
  assert.deepEqual(confirm([later, b]), [later, { ...b, updated_at: "server" }]);
});

test("a stale move requests one refresh and makes no second write", async t => {
  const request = t.mock.method(globalThis, "fetch", async () => Response.json({ error: "changed" }, { status: 409 }));
  const refresh = t.mock.fn();
  const change = practiceReorder([first], updates.slice(0, 1));
  await assert.rejects(change.save(refresh), /changed/);
  assert.equal(request.mock.callCount(), 1);
  assert.equal(refresh.mock.callCount(), 1);
});
