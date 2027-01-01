import test from "node:test";
import assert from "node:assert/strict";
import { expiredKeys, audioKey } from "../lib/chat-audio/cache.ts";

test("evict least recently played first above 50 MB and never extend the 30 day lifetime on replay", () => {
  const now = 40 * 86400000;
  const row = { size: 25_000_000, created: now };
  assert.deepEqual(expiredKeys([
    { ...row, key: "recent", played: 4 },
    { ...row, key: "early", played: 1 },
    { ...row, key: "expired", played: 6, created: now - 30 * 86400000 },
    { ...row, key: "other", played: 3 },
  ], now), ["expired", "early"]);
});

test("persistent audio keys are bounded to owner, chat, revision, voice and speed, without transcript", () => {
  const args = ["a", "c", "m", { voice: "af_heart", speed: 1, text: "Secret text." }];
  const key = audioKey(...args);
  assert.ok(!key.includes("Secret"));
  for (const [index, value] of [[0,"b"],[1,"d"],[2,"n"],[3,{ ...args[3], speed: 0.9 }],[3,{ ...args[3], voice: "bf_emma" }]]) {
    assert.notEqual(key, audioKey(...args.with(index, value)));
  }
});
