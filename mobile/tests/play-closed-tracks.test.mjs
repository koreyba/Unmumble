import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { nativeVersion } from "../scripts/native-versions.mjs";
import { publishClosedTracks, verifyReleaseMerge } from "../scripts/play-closed-tracks.mjs";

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
const listGroup = "GET /tracks/group-beta/releases";
const reads = [list, listGroup];
const tracks = "GET /edits/123/tracks";
const send = "POST /edits/123/bundles?uploadType=media";
const updateAlpha = "PUT /edits/123/tracks/alpha";
const updateGroup = "PUT /edits/123/tracks/group-beta";
const validate = "POST /edits/123:validate";
const discard = "DELETE /edits/123";
const currentGroup = { ...current, track: "group-beta" };
const publishedGroup = { ...published, track: "group-beta" };

function mockPlay(overrides = {}) {
  const calls = [];
  const replies = {
    [list]: { releases: [published] },
    [listGroup]: { releases: [publishedGroup] },
    "POST /edits": { id: "123" },
    [tracks]: { tracks: [current, currentGroup] },
    [send]: upload,
    [updateAlpha]: {},
    [updateGroup]: {},
    [validate]: {},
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

test("check reads both closed tracks without opening an edit, even during review", async () => {
  const api = mockPlay({ [listGroup]: { releases: [{ ...publishedGroup,
    releaseLifecycleState: "RELEASE_LIFECYCLE_STATE_IN_REVIEW" }] } });
  await publishClosedTracks(api);
  assert.deepEqual(api.keys(), reads);
});

test("missing and misdirected release lists block both check and submit", async () => {
  for (const endpoint of reads) {
    for (const releases of [[], [{ ...published, track: "production" }]]) {
      for (const inputs of [{}, build]) {
        const api = mockPlay({ [endpoint]: { releases } });
        await assert.rejects(publishClosedTracks({ ...inputs, ...api }), /closed track/);
        assert.ok(api.keys().every(key => reads.includes(key)));
      }
    }
  }
});

test("one verified AAB, two identical closed releases and one review-safe commit", async () => {
  const api = mockPlay();
  await publishClosedTracks({ ...build, ...api });
  assert.deepEqual(api.keys(), [...reads, "POST /edits", tracks, send, updateAlpha, updateGroup, validate, commit]);
  const body = key => api.calls.find(call => call.key === key).body;
  assert.equal(body(send), bundle);
  const { track, releases } = body(updateAlpha);
  assert.equal(track, "alpha");
  assert.deepEqual(body(updateGroup), { track: "group-beta", releases });
  assert.equal(releases.length, 1);
  const { releaseNotes, ...release } = releases[0];
  assert.deepEqual(release, { name: "0.2.4 (172)", status: "completed", versionCodes: ["172"] });
  assert.deepEqual(releaseNotes.map(note => note.language), ["en-US", "ru-RU"]);
  assert.ok(releaseNotes.every(note => note.text.length > 0 && [...note.text].length <= 500));
});

const matching = { ...published, releaseName: "0.2.4 (172)", activeArtifacts: [{ versionCode: 172 }] };

test("retry only succeeds without another edit if both tracks have the target release", async () => {
  for (const state of ["IN_REVIEW", "QUEUED", "PUBLISHED", "APPROVED_NOT_PUBLISHED"]) {
    const existing = { ...matching, releaseLifecycleState: "RELEASE_LIFECYCLE_STATE_" + state };
    const api = mockPlay({
      [list]: { releases: [published, existing] },
      [listGroup]: { releases: [{ ...matching, track: "group-beta" }] },
    });
    assert.match(await publishClosedTracks({ ...build, ...api }), /Already submitted/);
    assert.deepEqual(api.keys(), reads);
  }
});

test("a partial submission needs reconciliation, never a duplicate upload", async () => {
  for (const [endpoint, track] of [[list, "alpha"], [listGroup, "group-beta"]]) {
    const api = mockPlay({ [endpoint]: { releases: [{ ...matching, track }] } });
    await assert.rejects(publishClosedTracks({ ...build, ...api }), /only on/);
    assert.deepEqual(api.keys(), reads);
  }
});

test("a conflict on either track prevents starting an edit", async () => {
  for (const [endpoint, track] of [[list, "alpha"], [listGroup, "group-beta"]]) {
    for (const change of [{ releaseLifecycleState: "RELEASE_LIFECYCLE_STATE_IN_REVIEW" },
      { activeArtifacts: [{ versionCode: 172 }] }, { activeArtifacts: [{ versionCode: 173 }] },
      { activeArtifacts: [] }, { activeArtifacts: [{}] }]) {
      const api = mockPlay({ [endpoint]: { releases: [{ ...published, track, ...change }] } });
      await assert.rejects(publishClosedTracks({ ...build, ...api }), /pending release/);
      assert.ok(api.keys().every(key => reads.includes(key)));
    }
  }
});

test("only use a valid edit identifier as a single path segment", async () => {
  for (const id of [null, "", "..", "12/34", "edit?query", "123#fragment"]) {
    const api = mockPlay({ "POST /edits": { id } });
    await assert.rejects(publishClosedTracks({ ...build, ...api }), /valid edit ID/);
    assert.deepEqual(api.keys(), [...reads, "POST /edits"]);
  }
});

test("recheck drafts and version codes inside the edit before uploading", async () => {
  for (const items of [[current, currentGroup, { track: "beta", releases: [{ status: "draft" }] }],
    [currentGroup, { track: "alpha", releases: [{ status: "completed", versionCodes: ["173"] }] }],
    [current, { track: "group-beta", releases: [{ status: "completed", versionCodes: ["172"] }] }],
    [current, { track: "group-beta", releases: [{ status: "inProgress", versionCodes: ["166"] }] }],
    [current, { track: "group-beta", releases: [{ status: "completed", versionCodes: ["invalid"] }] }],
    [current], [currentGroup], []]) {
    const api = mockPlay({ [tracks]: { tracks: items } });
    await assert.rejects(publishClosedTracks({ ...build, ...api }), /Play drafts/);
    assert.deepEqual(api.keys(), [...reads, "POST /edits", tracks, discard]);
  }
});

test("abort a mismatched upload before updating the track", async () => {
  for (const invalid of [{ ...upload, sha256: "wrong" }, { ...upload, versionCode: 171 }]) {
    const api = mockPlay({ [send]: invalid });
    await assert.rejects(publishClosedTracks({ ...build, ...api }), /checksum/);
    assert.deepEqual(api.keys().slice(-2), [send, discard]);
  }
});

test("discard the entire edit if either update, validation or the single commit fails", async () => {
  const writes = [updateAlpha, updateGroup, validate, commit];
  for (const failed of writes) {
    const error = new Error(failed === commit ? "review in progress" : "Play error");
    const api = mockPlay({ [failed]: error });
    await assert.rejects(publishClosedTracks({ ...build, ...api }), error);
    assert.deepEqual(api.keys(), [...reads, "POST /edits", tracks, send,
      ...writes.slice(0, writes.indexOf(failed) + 1), discard]);
  }
});
