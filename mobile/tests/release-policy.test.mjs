import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { checkReleaseTitle } from "../scripts/check-release-title.mjs";

const readJson = path => JSON.parse(readFileSync(new URL(path, import.meta.url), "utf8"));
const { mobile } = readJson("../../.release-please-manifest.json");
const check = (title, files, ref = "feature") => checkReleaseTitle({ title, head: { ref } }, files);

test("Release Please keeps the native version and lockfile in sync and creates draft mobile tags", () => {
  const lock = readJson("../package-lock.json");
  assert.equal(mobile, readJson("../package.json").version);
  assert.equal(lock.version, mobile);
  assert.equal(lock.packages[""].version, mobile);
  const { packages } = readJson("../../release-please-config.json");
  assert.deepEqual(Object.keys(packages), ["mobile"]);
  const config = packages.mobile;
  assert.equal(config["release-type"], "node");
  assert.equal(config.component, "mobile");
  assert.equal(config["bump-minor-pre-major"], true);
  assert.equal(config.draft, true);
  assert.equal(config["force-tag-creation"], true);
});

test("native changes, including mixed PRs, require a patch or feature title", () => {
  for (const file of [
    "mobile/native/android/Bridge.java", "mobile/ios/App/Translate/Action.swift",
    "mobile/scripts/native.mjs", "mobile/scripts/native-versions.mjs",
    "mobile/capacitor.config.json", "mobile/package.json", "mobile/package-lock.json",
  ]) {
    const files = [file, "app/page.jsx", "mobile/src/runtime.js", "mobile/tests/test.mjs"];
    check("fix(mobile): restore sign-in", files);
    check("feat(mobile): add dictation", files);
    for (const title of ["Try this", "feat: missing scope", "fix(web): scope", "feat(mobile)!: major", "fix(mobile): "]) {
      assert.throws(() => check(title, files), /native changes/);
    }
  }
});

test("infrastructure-only chores do not require a version bump", () => {
  const files = ["mobile/scripts/native.mjs", "mobile/ios/App/App.xcodeproj/project.pbxproj", "mobile/README.md"];
  check("chore(mobile): automate versioning", files);
  assert.throws(() => check("chore(mobile): change bridge", [...files, "mobile/native/android/Bridge.java"]));
});

test("unrelated web, OTA, listing and test PRs keep their existing title conventions", () => {
  for (const file of ["mobile/src/runtime.js", "mobile/tests/browser.mjs", "mobile/play/listing/verify.mjs"]) {
    check("feat: change shared screens", ["app/page.jsx", file]);
    check("Fix a typo", [file]);
  }
  check("feat: server changes", ["worker/api.ts", "package.json"]);
  for (const file of ["mobile/index.html", "mobile/scripts/build.mjs", "mobile/README.md"]) {
    check("docs: describe updates", [file]);
    assert.throws(() => check("feat(mobile): web update", [file]), /non-release/);
    assert.throws(() => check("feat: web update", [file]), /non-release/);
  }
});

test("only the generated release PR may use its special title for the version files", () => {
  const ref = "release-please--branches--main--components--mobile";
  const files = [".release-please-manifest.json", "mobile/package.json", "mobile/package-lock.json", "mobile/CHANGELOG.md"];
  const title = "chore(main): release mobile " + mobile;
  check(title, files, ref);
  assert.throws(() => check(title, files));
  assert.throws(() => check(title + "0", files, ref));
  assert.throws(() => check(title, [...files, "mobile/ios/Bridge.swift"], ref));
});
