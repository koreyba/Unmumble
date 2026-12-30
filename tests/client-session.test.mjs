import assert from "node:assert/strict";
import test from "node:test";

import {
  accountSession,
  readAccountSession,
  completeSignOut,
  signInHref,
  waitForProgressVisit,
  APP_LOGOUT_HREF,
  SIGN_OUT_HREF,
} from "../lib/client-session.ts";

test("account session uses the public optional-session endpoint and validates identity", async () => {
  const calls = [];
  const user = await accountSession(async (input, init) => {
    calls.push([input, init]);
    return Response.json({ user: { id: "subject-1", email: "learner@example.com", name: "Learner" } });
  });

  assert.deepEqual(user, { id: "subject-1", email: "learner@example.com", name: "Learner" });
  assert.deepEqual(calls, [["/api/session", { cache: "no-store", credentials: "same-origin" }]]);
});

test("account session safely falls back to guest for invalid or unavailable responses", async () => {
  assert.equal(await accountSession(async () => Response.json({ user: null })), null);
  assert.equal(await accountSession(async () => Response.json({ user: { id: "" } })), null);
  assert.equal(await accountSession(async () => new Response("bad", { status: 503 })), null);
  assert.equal(await accountSession(async () => { throw new Error("offline"); }), null);
});

test("personal pages can retry a session outage without signing the learner out", async () => {
  await assert.rejects(readAccountSession(async () => new Response(null, { status: 503 })));
  await assert.rejects(readAccountSession(async () => { throw new Error("offline"); }));
  assert.equal(await readAccountSession(async () => Response.json({ user: null })), null);
});

test("visits never delay session discovery and failed writes retry without persistent storage", async t => {
  const previous = globalThis.document;
  const storage = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
  globalThis.document = Object.assign(new EventTarget(), { visibilityState: "visible" });
  Object.defineProperty(globalThis, "localStorage", {
    configurable: true, get() { throw new Error("Storage blocked"); },
  });
  t.after(async () => {
    await accountSession(async () => Response.json({ user: null }));
    globalThis.document = previous;
    if (storage) Object.defineProperty(globalThis, "localStorage", storage);
    else delete globalThis.localStorage;
  });
  const firstVisit = Promise.withResolvers();
  const attempts = [];
  t.mock.method(globalThis, "fetch", async (path, init) => {
    attempts.push([path, init.method, JSON.parse(init.body).accountId]);
    if (attempts.length === 1) return firstVisit.promise;
    return Response.json({ date: new Date().toLocaleDateString("sv-SE") });
  });

  const session = await accountSession(async () => Response.json({ user: { id: "reader" } }));
  assert.equal(session.id, "reader");
  let done = false;
  const reading = waitForProgressVisit().then(() => { done = true; });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(done, false);
  firstVisit.reject(new Error("Offline"));
  await reading;

  for (let i = 0; i < 2; i++) {
    document.dispatchEvent(new Event("visibilitychange"));
    await waitForProgressVisit();
  }
  assert.deepEqual(attempts, Array(2).fill(["/api/progress/visit", "POST", "reader"]));
});

test("account links preserve approved public return paths and keep logout inside the app", () => {
  assert.equal(signInHref("/videos"), "/login?returnTo=%2Fvideos");
  assert.equal(signInHref("/trainer?phrase=get+it"), "/login?returnTo=%2Ftrainer%3Fphrase%3Dget%2Bit");
  assert.equal(SIGN_OUT_HREF, "/logout");
  assert.equal(APP_LOGOUT_HREF, "/api/logout");
});

test("logout revokes the Unmumble session and returns home without Access navigation", async () => {
  const calls = [];
  const completed = await completeSignOut(
    async (input, init) => {
      calls.push([input, init]);
      return new Response("signed out");
    },
    (target) => calls.push(["navigate", target]),
  );

  assert.equal(completed, true);
  assert.deepEqual(calls, [
    ["/api/logout", {
      method: "POST",
      cache: "no-store",
      credentials: "same-origin",
    }],
    ["navigate", "/"],
  ]);
});

test("logout stays on the app error state when persistent guest mode cannot be set", async () => {
  const navigations = [];
  const completed = await completeSignOut(
    async () => { throw new Error("offline"); },
    (target) => navigations.push(target),
  );
  assert.equal(completed, false);
  assert.deepEqual(navigations, []);
});
