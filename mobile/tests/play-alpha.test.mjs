import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { nativeVersion } from "../scripts/native-versions.mjs";
import { publishAlpha, verifyReleaseMerge } from "../scripts/play-alpha.mjs";

test("only the exact merged mobile Release Please PR qualifies", () => {
  const { version } = nativeVersion();
  const head = { repo: { full_name: "koreyba/Unmumble" }, ref: "release-please--branches--main--components--mobile" };
  const pr = { title: "chore(main): release mobile " + version, head, base: { ref: "main" },
    merge_commit_sha: "abc", merged_at: "2026-01-02T03:04:05Z" };
  verifyReleaseMerge([pr], "abc", version);
  for (const change of [
    { merged_at: null }, { merge_commit_sha: "old" }, { title: "chore(mobile): rebuild" },
    { head: { ...head, ref: "feature" } }, { head: { ...head, repo: { full_name: "fork/Unmumble" } } },
    { base: { ref: "other" } },
  ]) {
    assert.throws(() => verifyReleaseMerge([{ ...pr, ...change }], "abc", version), /Release Please/);
  }
  assert.throws(() => verifyReleaseMerge([], "abc", version), /Release Please/);
  assert.throws(() => verifyReleaseMerge([pr], "abc", "9.8.7"), /Release Please/);
});

const bundle = Buffer.from("signed bundle");
const build = { bundle, code: "172", version: "0.2.4" };
const published = { track: "alpha", releaseLifecycleState: "RELEASE_LIFECYCLE_STATE_PUBLISHED",
  activeArtifacts: [{ versionCode: 166 }] };
const current = { track: "alpha", releases: [{ status: "completed", versionCodes: ["166"] }] };
const upload = { versionCode: 172, sha256: createHash("sha256").update(bundle).digest("hex") };
const commit = "POST /edits/123:commit?changesInReviewBehavior=ERROR_IF_IN_REVIEW";
const list = "GET /tracks/alpha/releases";
const tracks = "GET /edits/123/tracks";
const send = "POST /edits/123/bundles?uploadType=media";

function mockPlay(overrides = {}) {
  const calls = [];
  const replies = {
    [list]: { releases: [published] },
    "POST /edits": { id: "123" },
    [tracks]: { tracks: [current] },
    [send]: upload,
    "PUT /edits/123/tracks/alpha": {},
    "POST /edits/123:validate": {},
    [commit]: {},
    "DELETE /edits/123": {},
    ...overrides,
  };
  async function request(method, path, body) {
    const key = method + " " + path;
    calls.push({ key, body });
    assert.ok(Object.hasOwn(replies, key), "Unexpected Play call: " + key);
    if (replies[key] instanceof Error) throw replies[key];
    return replies[key];
  }
  return { request, calls, keys: () => calls.map(c => c.key) };
}

test("checking access only reads the existing alpha track", async () => {
  const api = mockPlay();
  await publishAlpha(api);
  assert.deepEqual(api.keys(), [list]);
  for (const releases of [[], [{ ...published, track: "production" }]]) {
    await assert.rejects(publishAlpha(mockPlay({ [list]: { releases } })), /closed alpha/);
  }
});

test("submit only the verified AAB to alpha and request review without overriding another review", async () => {
  const api = mockPlay();
  await publishAlpha({ ...build, ...api });
  assert.deepEqual(api.keys(), [list, "POST /edits", tracks, send, "PUT /edits/123/tracks/alpha",
    "POST /edits/123:validate", commit]);
  assert.equal(api.calls[3].body, bundle);
  const { track, releases } = api.calls[4].body;
  assert.equal(track, "alpha");
  assert.equal(releases.length, 1);
  const { releaseNotes, ...release } = releases[0];
  assert.deepEqual(release, { name: "0.2.4 (172)", status: "completed", versionCodes: ["172"] });
  assert.deepEqual(releaseNotes.map(note => note.language), ["en-US", "ru-RU"]);
  assert.ok(releaseNotes.every(note => note.text.length > 0 && [...note.text].length <= 500));
});

test("retrying a submitted release does not create another edit", async () => {
  for (const state of ["IN_REVIEW", "QUEUED", "PUBLISHED", "APPROVED_NOT_PUBLISHED"]) {
    const existing = { ...published, releaseName: "0.2.4 (172)", activeArtifacts: [{ versionCode: 172 }],
      releaseLifecycleState: "RELEASE_LIFECYCLE_STATE_" + state };
    const api = mockPlay({ [list]: { releases: [published, existing] } });
    assert.match(await publishAlpha({ ...build, ...api }), /Already submitted/);
    assert.deepEqual(api.keys(), [list]);
  }
});

test("stop before opening an edit on a pending, conflicting or newer release", async () => {
  for (const change of [{ releaseLifecycleState: "RELEASE_LIFECYCLE_STATE_IN_REVIEW" },
    { activeArtifacts: [{ versionCode: 172 }] }, { activeArtifacts: [{ versionCode: 173 }] }]) {
    const api = mockPlay({ [list]: { releases: [{ ...published, ...change }] } });
    await assert.rejects(publishAlpha({ ...build, ...api }), /pending release/);
    assert.deepEqual(api.keys(), [list]);
  }
});

test("only use a valid edit identifier as a single path segment", async () => {
  for (const id of [null, "", "..", "12/34", "edit?query", "123#fragment"]) {
    const api = mockPlay({ "POST /edits": { id } });
    await assert.rejects(publishAlpha({ ...build, ...api }), /valid edit ID/);
    assert.deepEqual(api.keys(), [list, "POST /edits"]);
  }
});

test("recheck drafts and version codes inside the edit before uploading", async () => {
  for (const items of [[current, { track: "beta", releases: [{ status: "draft" }] }],
    [{ track: "alpha", releases: [{ status: "completed", versionCodes: ["173"] }] }], []]) {
    const api = mockPlay({ [tracks]: { tracks: items } });
    await assert.rejects(publishAlpha({ ...build, ...api }), /Play drafts/);
    assert.deepEqual(api.keys(), [list, "POST /edits", tracks, "DELETE /edits/123"]);
  }
});

test("abort a mismatched upload before updating the track", async () => {
  for (const invalid of [{ ...upload, sha256: "wrong" }, { ...upload, versionCode: 171 }]) {
    const api = mockPlay({ [send]: invalid });
    await assert.rejects(publishAlpha({ ...build, ...api }), /checksum/);
    assert.deepEqual(api.keys().slice(3), [send, "DELETE /edits/123"]);
  }
});

test("a review starting during upload never triggers a second commit", async () => {
  const api = mockPlay({ [commit]: new Error("review in progress") });
  await assert.rejects(publishAlpha({ ...build, ...api }), /review in progress/);
  assert.deepEqual(api.keys().slice(6), [commit, "DELETE /edits/123"]);
});
