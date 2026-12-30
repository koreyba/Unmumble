import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { nativeVersion } from "../scripts/native-versions.mjs";

const mobile = new URL("../", import.meta.url);
const read = file => readFileSync(new URL(file, mobile), "utf8");

test("native versions use the mobile package and full commit count or local override", () => {
  const { version } = JSON.parse(read("package.json"));
  const code = process.env.ANDROID_VERSION_CODE ?? execFileSync("git", ["rev-list", "--count", "HEAD"],
    { cwd: mobile, encoding: "utf8" }).trim();
  assert.deepEqual(nativeVersion(), { version, code });
  assert.deepEqual(nativeVersion({ code: "472" }), { version, code: "472" });
});

test("reject malformed values before writing Gradle or Xcode settings", () => {
  for (const version of ["0.1", "1.01.4", "1.0.0-beta", "1.0.0\nOTHER = true", null]) {
    assert.throws(() => nativeVersion({ version, code: "1" }), /major.minor.patch/);
  }
  for (const code of ["", "0", "012", "-1", "1.5", "1\nNEXT = 2", "1000000000"]) {
    assert.throws(() => nativeVersion({ code }), /build number/);
  }
});

test("both iOS configurations share generated versions without target overrides", () => {
  const project = read("ios/App/App.xcodeproj/project.pbxproj");
  assert.equal(project.match(/baseConfigurationReference = .*version\.xcconfig/g)?.length, 2);
  assert.doesNotMatch(project, /(?:MARKETING_VERSION|CURRENT_PROJECT_VERSION)\s*=/);
  for (const target of ["App", "Translate"]) {
    const plist = read(`ios/App/${target}/Info.plist`);
    assert.match(plist, /CFBundleShortVersionString<\/key>\s*<string>\$\(MARKETING_VERSION\)<\/string>/);
    assert.match(plist, /CFBundleVersion<\/key>\s*<string>\$\(CURRENT_PROJECT_VERSION\)<\/string>/);
  }
});

test("signed APK carries the expected native version", { skip: !process.env.TEST_APK }, () => {
  const { version, code } = nativeVersion();
  const manifest = execFileSync("aapt2", ["dump", "badging", "release/mobile/unmumble.apk"],
    { cwd: mobile, encoding: "utf8" });
  assert.equal(manifest.match(/^package: .*\bversionCode='([^']+)'/m)?.[1], code);
  assert.equal(manifest.match(/^package: .*\bversionName='([^']+)'/m)?.[1], version);
});
