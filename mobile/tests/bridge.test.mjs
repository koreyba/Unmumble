import test from "node:test";
import assert from "node:assert/strict";
import { beginLogin, demoLogin, finishLogin } from "../src/auth.js";
import { practiceRequest, reviewAccountHeaders } from "../../lib/vocabulary/review-request.ts";
import { nativeFetch } from "../src/transport.js";
import { pageTextChunks, vocabularyLimitMessage } from "../src/selection-limits.js";
import { createHash } from "node:crypto";

test("a reminder pins the counted course in a warm WebView without changing the device default", async t => {
  const key = "unmumble.study";
  const local = new Map([[key, "de"]]);
  const tab = new Map();
  const storage = map => ({ getItem: name => map.get(name), setItem: (name, value) => map.set(name, value) });
  globalThis.window = { localStorage: storage(local), sessionStorage: storage(tab) };
  t.after(() => { delete globalThis.window; });
  let document = 0;
  const open = async path => {
    window.location = new URL(path, "https://localhost");
    const course = await import("../../lib/learning-language.ts?document=" + ++document);
    return course.clientLanguage();
  };
  const reminder = "/practice?tab=review&from=reminder";
  assert.equal(await open("/trainer.html?phrase=hello&study=en"), "en");
  assert.equal(await open(reminder + "&study=de"), "de");
  assert.equal(await open("/practice?tab=review"), "de");
  // An older Android shell only counts English cards.
  assert.equal(await open(reminder), "en");
  assert.equal(await open("/practice?tab=review&study=de"), "en");
  assert.equal(local.get(key), "de");
});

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

test("native sign-in forwards a non-English course without changing legacy login parameters", async () => {
  const calls = [];
  const api = { openLogin: args => calls.push(args) };
  const storage = { setItem() {} };
  await beginLogin(api, storage);
  await beginLogin(api, storage, null, "en");
  await beginLogin(api, storage, null, "de");
  assert.ok(!("study" in calls[0]));
  assert.ok(!("study" in calls[1]));
  assert.equal(calls[2].study, "de");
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

test("the native bridge preserves Review ownership and acknowledgements across a session change", async () => {
  const account = "learner:xyz";
  const requestId = crypto.randomUUID();
  const calls = [];
  const fetch = nativeFetch({ request: async data => {
    calls.push(data);
    return { status: 200, body: "{}" };
  } }, new URL("https://localhost/"));
  const headers = reviewAccountHeaders(account);
  await fetch("/api/phrases?id=p1", { headers });
  await fetch("/api/practice-memory", {
    method: "POST", headers: { ...headers, "X-Practice-Request": requestId }, body: "{}",
  });
  assert.equal(calls.length, 2);
  for (const { path, method } of calls) {
    const req = new Request(new URL(path, "https://app.test"), { method });
    assert.ok(!path.includes("learner"));
    if (method === "GET") assert.equal(new URL(req.url).searchParams.get("id"), "p1");
    assert.deepEqual(await practiceRequest(req, account), { requestId: method === "GET" ? null : requestId });
    assert.equal((await practiceRequest(req, "other")).status, 409);
  }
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
    await beginLogin(api, storage, returnTo, "de");
    const callback = scheme + "://login?code=" + "a".repeat(43) + "&state=" + state;
    assert.deepEqual(await finishLogin(api, storage, callback, scheme),
      allowed ? { savePath: returnTo, study: "de" } : { savePath: null });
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

function nativeChat(request) {
  let callback;
  let removed = 0;
  let calls = 0;
  const api = {
    async addListener(name, receive) {
      assert.equal(name, "chatChunk");
      callback = receive;
      return { async remove() { removed++; } };
    },
    request(options) {
      calls++;
      assert.equal(options.path, "/api/ai/chats/chat-1/messages");
      assert.equal(options.method, "POST");
      assert.equal(options.body, "{}");
      assert.ok(options.streamId);
      return request(options.streamId, callback);
    },
  };
  const fetch = nativeFetch(api, new URL("https://localhost/"));
  return {
    send: signal => fetch("/api/ai/chats/chat-1/messages", {
      method: "POST", headers: { Accept: "text/event-stream" }, body: "{}", signal,
    }),
    verify() {
      assert.equal(calls, 1);
      assert.equal(removed, 1);
    },
  };
}

test("chat reads each native event before completion and ignores other turns", { timeout: 2000 }, async () => {
  const end = Promise.withResolvers();
  const chat = nativeChat(async (streamId, emit) => {
    emit({ streamId: "another-turn", line: "data: wrong" });
    emit({ streamId, line: 'data: {"type":"data-activity","data":"exercise","transient":true}' });
    emit({ streamId, line: 'data: {"delta":"Привет"}' });
    await end.promise;
    emit({ streamId, line: "data: [DONE]" });
    return { status: 200, contentType: "text/event-stream" };
  });
  const reply = await chat.send();
  assert.equal(reply.headers.get("Content-Type"), "text/event-stream");
  const reader = reply.body.pipeThrough(new TextDecoderStream()).getReader();
  assert.equal((await reader.read()).value, 'data: {"type":"data-activity","data":"exercise","transient":true}\n\n');
  assert.equal((await reader.read()).value, 'data: {"delta":"Привет"}\n\n');
  end.resolve();
  assert.equal((await reader.read()).value, "data: [DONE]\n\n");
  assert.equal((await reader.read()).done, true);
  chat.verify();
});

test("old shells and quota errors return the original response without a second POST", async () => {
  for (const result of [
    { status: 200, body: "data: [DONE]\n\n", contentType: "text/event-stream" },
    { status: 429, body: '{"code":"quota_exhausted"}', contentType: "application/json" },
  ]) {
    const chat = nativeChat(async () => result);
    const response = await chat.send();
    assert.equal(response.status, result.status);
    assert.equal(response.headers.get("Content-Type"), result.contentType);
    assert.equal(await response.text(), result.body);
    chat.verify();
  }
});

test("stopping or losing the native stream detaches the listener and rejects the partial reply", async () => {
  for (const stop of [false, true]) {
    const end = Promise.withResolvers();
    const controller = new AbortController();
    const chat = nativeChat(async (streamId, emit) => {
      emit({ streamId, line: "data: first" });
      await end.promise;
      emit({ streamId, line: "data: late" });
      throw new Error("Unreachable");
    });
    const response = await chat.send(controller.signal);
    const result = response.text();
    if (stop) controller.abort();
    end.resolve();
    await assert.rejects(result, stop ? { name: "AbortError" } : /Unreachable/);
    chat.verify();
  }
});
