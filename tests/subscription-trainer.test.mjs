import assert from "node:assert/strict";
import test from "node:test";
import { createTrainer, nextTurn } from "./helpers/trainer-harness.mjs";

test("YouGlish stops a denied example and cannot autoplay past the allowance", async () => {
  const calls = [];
  const trainer = await createTrainer({
    fetchImpl: async (url, init) => {
      if (url === "/api/session") return Response.json({ user: { id: "learner" }, billingMode: "enforce" });
      if (url === "/api/subscription/youglish") {
        calls.push(JSON.parse(init.body).clip);
        return Response.json({}, { status: 429 });
      }
      return Response.json({ phrases: [], examples: [], videos: [] });
    },
  });
  try {
    trainer.events.onVideoChange({ video: "abcdefghijk", trackNumber: 0 });
    await nextTurn();
    trainer.events.onPlayerStateChange({ state: 1 });
    assert.equal(calls.length, 1);
    assert.ok(trainer.widgetCalls.pause > 0);
    assert.match(trainer.providerStatus.textContent, /daily YouGlish limit/);
    assert.deepEqual(trainer.scriptErrors, []);
  } finally { trainer.close(); }
});

test("YouGlish needs an explicit allowance decision, even on a successful HTTP response", async () => {
  const trainer = await createTrainer({
    fetchImpl: async url => {
      if (url === "/api/session") return Response.json({ user: { id: "learner" }, billingMode: "enforce" });
      if (url === "/api/subscription/youglish") return new Response("<html>sign in</html>");
      return Response.json({ phrases: [], examples: [], videos: [] });
    },
  });
  try {
    trainer.events.onVideoChange({ video: "abcdefghijk", trackNumber: 0 });
    await nextTurn();
    assert.equal(trainer.widgetCalls.play, 0);
    assert.match(trainer.providerStatus.textContent, /Could not check/);
  } finally { trainer.close(); }
});

test("a session outage cannot silently start unmetered YouGlish playback", async () => {
  const trainer = await createTrainer({
    fetchImpl: async url => url === "/api/session"
      ? new Response("", { status: 503 }) : Response.json({ phrases: [], examples: [], videos: [] }),
  });
  try {
    assert.equal(trainer.widgetCalls.fetch.length, 0);
    assert.match(trainer.providerStatus.textContent, /Could not check/);
    assert.deepEqual(trainer.scriptErrors, []);
  } finally { trainer.close(); }
});

test("a delayed approval for an old clip never starts the denied current clip", async () => {
  const pending = Promise.withResolvers();
  let requests = 0;
  const trainer = await createTrainer({
    fetchImpl: async url => {
      if (url === "/api/session") return Response.json({ user: { id: "learner" }, billingMode: "enforce" });
      if (url === "/api/subscription/youglish") return ++requests === 1 ? pending.promise : Response.json({}, { status: 429 });
      return Response.json({ phrases: [], examples: [], videos: [] });
    },
  });
  try {
    trainer.events.onVideoChange({ video: "abcdefghijk", trackNumber: 0 });
    trainer.events.onVideoChange({ video: "lmnopqrstuv", trackNumber: 1 });
    await nextTurn();
    pending.resolve(Response.json({ ok: true }));
    await nextTurn();
    assert.equal(requests, 2);
    assert.equal(trainer.widgetCalls.play, 0);
    assert.match(trainer.providerStatus.textContent, /daily YouGlish limit/);
  } finally { trainer.close(); }
});

test("YouGlish starts playback after a confirmed allowance", async () => {
  const grant = Promise.withResolvers();
  const trainer = await createTrainer({
    fetchImpl: async url => {
      if (url === "/api/session") return Response.json({ user: { id: "learner" }, billingMode: "enforce" });
      if (url === "/api/subscription/youglish") return grant.promise;
      return Response.json({ phrases: [], examples: [], videos: [] });
    },
  });
  try {
    trainer.events.onVideoChange({ video: "abcdefghijk", trackNumber: 0 });
    assert.equal(trainer.widgetCalls.play, 0);
    grant.resolve(Response.json({ ok: true }));
    await nextTurn();
    assert.equal(trainer.widgetCalls.play, 1);
    assert.deepEqual(trainer.scriptErrors, []);
  } finally { trainer.close(); }
});

for (const control of ["playPause", "replay"]) {
  test("YouGlish " + control + " retries the current allowance after a service outage", async t => {
    const grant = Promise.withResolvers();
    const clips = [];
    const trainer = await createTrainer({
      fetchImpl: async (url, init) => {
        if (url === "/api/session") return Response.json({ user: { id: "learner" }, billingMode: "enforce" });
        if (url === "/api/subscription/youglish") {
          clips.push(JSON.parse(init.body).clip);
          return clips.length === 1 ? new Response("", { status: 503 }) : grant.promise;
        }
        return Response.json({ phrases: [], examples: [], videos: [] });
      },
    });
    t.after(trainer.close);
    trainer.events.onVideoChange({ video: "abcdefghijk", trackNumber: 0 });
    await nextTurn();
    trainer.controls[control].click();
    trainer.controls[control].click();
    await nextTurn();
    assert.deepEqual(clips, ["abcdefghijk", "abcdefghijk"]);
    assert.equal(trainer.widgetCalls.play, 0);
    grant.resolve(Response.json({ ok: true }));
    await nextTurn();
    assert.equal(trainer.widgetCalls.play, 1);
    assert.doesNotMatch(trainer.providerStatus.textContent, /Could not check/);
    assert.deepEqual(trainer.scriptErrors, []);
  });
}

test("a delayed approval cannot resume a rejected final phrase candidate", async t => {
  const grant = Promise.withResolvers();
  const trainer = await createTrainer({
    url: "https://listen-to-learn.test/trainer?phrase=it+was+there&phraseId=phrase-1",
    fetchImpl: async url => {
      if (url === "/api/session") return Response.json({ user: { id: "learner" }, billingMode: "enforce" });
      if (url === "/api/subscription/youglish") return grant.promise;
      return Response.json({ phrases: [], examples: [], videos: [] });
    },
  });
  t.after(trainer.close);
  trainer.events.onFetchDone({ totalResult: 1 });
  trainer.events.onVideoChange({ trackNumber: 0, video: "badclip0002" });
  trainer.events.onCaptionChange({ video: "badclip0002", caption: "[[[it]]] [[[was]]] lost but [[[there]]] were clues." });
  grant.resolve(Response.json({ ok: true }));
  await nextTurn();
  assert.match(trainer.providerStatus.textContent, /No exact examples/i);
  assert.equal(trainer.widgetCalls.play, 0);
});
