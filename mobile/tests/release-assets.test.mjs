import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { test } from "node:test";
import { attachRelease } from "../scripts/attach-release.mjs";
import { nativeVersion } from "../scripts/native-versions.mjs";

test("draft uploads use only the matching signed binaries and are safe to retry", t => {
  const dir = mkdtempSync(join(tmpdir(), "mobile-assets-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  for (const name of ["unmumble.apk", "unmumble.aab", "latest.json"]) writeFileSync(join(dir, name), name);

  const { version, code } = nativeVersion();
  const tag = "mobile-v" + version;
  const sha = "1".repeat(40);
  const release = { isDraft: true, tagName: tag, assets: [] };
  const batches = [];
  function gh(command, action, ref, ...paths) {
    if (command === "api") {
      assert.equal(action, "repos/{owner}/{repo}/git/ref/tags/" + tag);
      return sha;
    }
    assert.equal(command, "release");
    assert.equal(ref, tag);
    if (action === "view") return JSON.stringify(release);
    assert.equal(action, "upload");
    batches.push(paths.map(path => basename(path)));
    for (const path of paths) {
      const digest = "sha256:" + createHash("sha256").update(readFileSync(path)).digest("hex");
      release.assets.push({ name: basename(path), digest });
    }
  }

  const run = () => attachRelease(dir, sha, gh);
  assert.throws(() => attachRelease(dir, "2".repeat(40), gh), /Tag does not point/);
  release.isDraft = false;
  assert.throws(run, /matching draft/);
  release.isDraft = true;
  const base = `Unmumble-${version}-${code}`;
  run();
  run();
  assert.deepEqual(batches, [[base + ".apk", base + ".aab", "SHA256SUMS"]]);
  release.assets.splice(1, 1);
  run();
  assert.deepEqual(batches[1], [base + ".aab"]);
  writeFileSync(join(dir, "unmumble.apk"), "different binary");
  assert.throws(run, /Conflicting release asset/);
  assert.equal(batches.length, 2);
});
