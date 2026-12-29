import test from "node:test";
import assert from "node:assert/strict";
import { beginLogin, demoLogin, finishLogin } from "../src/auth.js";
import { nativeFetch } from "../src/transport.js";
import { pageTextChunks, vocabularyLimitMessage } from "../src/selection-limits.js";
import { createHash } from "node:crypto";

test("demo sign-in binds a one-use ticket to this device and does not forward the demo password", async () => {
  const exchanges = [];
  const code = "X".repeat(43);
  let challenge;
  const api = {
    request: async ({ method, path, body }) => {
      assert.equal(path, "/api/demo-access");
      assert.equal(method, "POST");
      const request = JSON.parse(body);
      challenge = request.challenge;
      return request.access === "demo" ? { status: 200, body: JSON.stringify({ code }) } : { status: 401 };
    },
    exchange: data => exchanges.push(data),
  };
  const pending = new Map();
  const storage = {
    getItem: key => pending.get(key), setItem: (key, value) => pending.set(key, value), removeItem: key => pending.delete(key),
  };
  await assert.rejects(demoLogin(api, "invalid", storage));
  let state;
  await beginLogin({ openLogin: data => { state = data.state; } }, storage);
  await demoLogin(api, "demo", storage);
  const callback = "online.unmumble.app://login?code=" + code + "&state=" + state;
  assert.equal(await finishLogin(api, storage, callback, "online.unmumble.app"), undefined);
  assert.equal(exchanges.length, 1);
  const { verifier } = exchanges[0];
  assert.deepEqual(exchanges[0], { code, verifier });
  assert.equal(createHash("sha256").update(verifier).digest("base64url"), challenge);
});

test("the callback must match the pending flow and is consumed just once", async () => {
  const calls = [];
  const api = { openLogin: args => calls.push(args), exchange: args => calls.push(args) };
  const storage = {
    value: null, getItem() { return this.value; }, setItem(_, value) { this.value = value; }, removeItem() { this.value = null; },
  };
  await beginLogin(api, storage);
  const { challenge, state } = calls[0];
  const code = "c".repeat(43);
  const callback = "online.unmumble.app://login?code=" + code + "&state=" + state;
  const complete = url => finishLogin(api, storage, url, "online.unmumble.app");
  await complete(callback + "x");
  await complete(callback.replace("app:", "app.stage:"));
  assert.equal(calls.length, 1);
  assert.deepEqual(await complete(callback), { savePath: null });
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

test("a native trainer login resumes only local Practice or Videos saves", async () => {
  const id = crypto.randomUUID();
  const scheme = "online.unmumble.app";
  for (const [returnTo, allowed] of [
    ["/practice?save=" + id, true], ["/videos?save=" + id, true],
    ["//other.example/videos?save=" + id, false], ["/videos?save=" + id + "&extra=1", false],
    ["/trainer?phrase=listening", false],
  ]) {
    const storage = {
      getItem() { return this.value; }, setItem(_, value) { this.value = value; }, removeItem() { this.value = null; },
    };
    let state;
    const api = { openLogin: args => { state = args.state; }, exchange: async () => {} };
    await beginLogin(api, storage, returnTo);
    const callback = scheme + "://login?code=" + "a".repeat(43) + "&state=" + state;
    assert.deepEqual(await finishLogin(api, storage, callback, scheme), { savePath: allowed ? returnTo : null });
  }
});

test("dictation carries a full clip across the text bridge and drops a cancelled reply", async () => {
  const body = JSON.stringify({ audio: Buffer.alloc(960000, 0x7f).toString("base64") });
  const controller = new AbortController();
  const api = { request: async data => {
    assert.equal(data.path, "/api/ai/dictation");
    assert.equal(data.method, "POST");
    assert.equal(data.body.length, body.length);
    assert.ok(data.body === body);
    controller.abort();
    return { status: 200, body: JSON.stringify({ text: "late" }) };
  } };
  const fetch = nativeFetch(api, new URL("https://localhost/"), async () => "browser");
  await assert.rejects(fetch("/api/ai/dictation", {
    method: "POST", signal: controller.signal, body, headers: { "Content-Type": "application/json" },
  }), /abort/i);
});

test("cancelling while reading the clip prevents native dispatch", async () => {
  const controller = new AbortController();
  let requests = 0;
  const fetch = nativeFetch({ request: async () => {
    requests++;
    return { status: 200, body: "{}" };
  } }, new URL("https://localhost/"), async () => "browser");
  const pending = fetch("/api/ai/dictation", {
    method: "POST", signal: controller.signal, body: JSON.stringify({ audio: "AA==" }),
  });
  controller.abort();
  await assert.rejects(pending, { name: "AbortError" });
  assert.equal(requests, 0);
});
