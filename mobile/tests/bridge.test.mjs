import test from "node:test";
import assert from "node:assert/strict";
import { beginLogin, finishLogin } from "../src/auth.js";
import { nativeFetch } from "../src/transport.js";
import { pageTextChunks, vocabularyLimitMessage } from "../src/selection-limits.js";
import { createHash } from "node:crypto";

test("the callback must match the pending flow and is consumed just once", async () => {
  const calls = [];
  const api = { openLogin: args => calls.push(args), exchange: args => calls.push(args) };
  const storage = {
    value: null, getItem() { return this.value; }, setItem(_, value) { this.value = value; }, removeItem() { this.value = null; },
  };
  await beginLogin(api, storage, "/practice?view=focus");
  const { challenge, state } = calls[0];
  const code = "c".repeat(43);
  const callback = "online.unmumble.app://login?code=" + code + "&state=" + state;
  const complete = url => finishLogin(api, storage, url, "online.unmumble.app");
  await complete(callback + "x");
  await complete(callback.replace("app:", "app.stage:"));
  assert.equal(calls.length, 1);
  assert.equal(await complete(callback), "/practice?view=focus");
  assert.equal(await complete(callback), undefined);
  assert.equal(calls.length, 2);
  assert.equal(createHash("sha256").update(calls[1].verifier).digest("base64url"), challenge);
  assert.equal(calls[1].code, code);
});

test("only app API requests cross the bridge, with no arbitrary headers or credentials", async () => {
  const calls = [];
  const api = { request: async data => {
    calls.push(data);
    return { status: 201, body: '{"id":"123"}' };
  } };
  const fetch = nativeFetch(api, new URL("https://localhost/"), async () => "browser");
  assert.equal(await fetch("//outside.test/api/phrases"), "browser");
  assert.equal(await fetch("/locales/uk.json"), "browser");
  const response = await fetch("/api/phrases", {
    method: "POST", headers: { Authorization: "ignored" }, body: JSON.stringify({ text: "hold off" }),
  });
  assert.equal(response.status, 201);
  assert.equal((await response.json()).id, "123");
  assert.deepEqual(calls, [{ path: "/api/phrases", method: "POST", body: '{"text":"hold off"}' }]);
  await assert.rejects(fetch("/api/session", { signal: AbortSignal.abort() }), /abort/i);
  assert.equal(calls.length, 1);
});

test("limits match the Chrome companion, including a split next to a surrogate pair", () => {
  const long = "x".repeat(499) + "📘".repeat(2);
  const chunks = [...pageTextChunks(long)];
  assert.deepEqual(chunks, ["x".repeat(499), "📘📘"]);
  assert.equal(vocabularyLimitMessage("x".repeat(240), "x".repeat(1000)), null);
  assert.match(vocabularyLimitMessage("x".repeat(241), "word"), /240/);
  assert.match(vocabularyLimitMessage("word", "x".repeat(1001)), /1000/);
});
