import assert from "node:assert/strict";
import test from "node:test";
import { guestLoginRedirect } from "../lib/guest-access.ts";

function storage() {
  const values = new Map();
  return {
    getItem: key => values.get(key) ?? null,
    setItem: (key, value) => values.set(key, value),
    removeItem: key => values.delete(key),
  };
}

test("a guest Library save survives sign-in in the original course, including after another tab switches", async t => {
  const location = new URL("https://unmumble.online/library");
  location.assign = location.replace = path => { location.href = new URL(path, location).href; };
  const history = { replaceState: (_, __, path) => location.assign(path) };
  const localStorage = storage();
  const sessionStorage = storage();
  const window = { location, history, localStorage, sessionStorage };
  for (const [name, value] of Object.entries({ window, sessionStorage, location })) {
    const original = Object.getOwnPropertyDescriptor(globalThis, name);
    Object.defineProperty(globalThis, name, { value, configurable: true });
    t.after(() => original ? Object.defineProperty(globalThis, name, original) : delete globalThis[name]);
  }

  let user = null;
  const posts = [];
  t.mock.method(globalThis, "fetch", async (path, init) => {
    if (path === "/api/session") return Response.json({ studyLanguages: ["en", "de"], user });
    posts.push([path, JSON.parse(init.body)]);
    return Response.json({ id: "de-001" });
  });

  // Like a fresh page, resolve the course only after the browser storage is ready.
  localStorage.setItem("unmumble.study", "de");
  const { readAccountSession, signInHref } = await import("../lib/client-session.ts");
  const { requestPhraseSave, storePendingSave, pendingSave, saveReturnTo, finishPendingSave } =
    await import("../lib/pending-save.ts");
  assert.equal(await readAccountSession(), null);
  const legacy = JSON.stringify({
    id: "older", destination: "/practice", payload: { text: "morning" }, expires: Date.now() + 60_000,
  });
  sessionStorage.setItem("unmumble.pendingSave", legacy);
  requestPhraseSave("Guten Morgen");
  const { save } = pendingSave("/practice", false);
  assert.equal(location.pathname + location.search, "/practice?save=" + save.id);
  assert.equal(sessionStorage.getItem("unmumble.pendingSave"), legacy);
  assert.deepEqual(posts, []);

  const login = new URL(signInHref(saveReturnTo(save)), location);
  assert.equal(login.searchParams.get("study"), "de");
  assert.equal(login.searchParams.get("returnTo"), saveReturnTo(save));
  localStorage.setItem("unmumble.study", "en"); // Shared device preference changed in another tab.
  location.assign(guestLoginRedirect(new Request(login)));
  const callback = await import("../lib/learning-language.ts?callback");
  assert.equal(callback.clientLanguage(), "de");
  user = { id: "learner" };
  const signedIn = Boolean(await readAccountSession());
  const resumed = pendingSave("/practice", signedIn);
  assert.deepEqual(resumed.save, save);
  await finishPendingSave(resumed.save, callback.studyFetch);
  assert.deepEqual(posts, [["/api/phrases?study=de", { text: "Guten Morgen" }]]);

  for (const id of [save.id, "older"]) {
    location.assign("/practice?save=" + id);
    assert.deepEqual(pendingSave("/practice", true), { save: null, unavailable: true });
  }
  assert.equal(sessionStorage.getItem("unmumble.pendingSave"), legacy);

  const example = { externalId: "example0001", provider: "youglish" };
  const video = { videoId: example.externalId, originQuery: "Guten Morgen" };
  for (const selection of [
    { destination: "/practice", payload: save.payload, example },
    { destination: "/videos", payload: video },
  ]) {
    const draft = storePendingSave({ id: crypto.randomUUID(), ...selection });
    location.assign(saveReturnTo(draft));
    await finishPendingSave(pendingSave(draft.destination, true).save);
  }
  assert.deepEqual(posts.slice(1), [
    ["/api/phrases?study=de", save.payload],
    ["/api/examples?study=de", { ...example, phraseId: "de-001" }],
    ["/api/videos?study=de", video],
  ]);
});
