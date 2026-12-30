import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync, existsSync } from "node:fs";
import { createHash } from "node:crypto";
import { activateBundle } from "../src/updates.js";

test("mobile build produces the local entry point and trainer assets", () => {
  for (const name of ["index.html", "trainer.html", "theme-controller.js", "caption-navigation.js", "english-speech.js", "selection-toolbar.js", "favicon.svg"]) {
    assert.ok(existsSync(new URL("../www/" + name, import.meta.url)), "missing " + name);
  }
  assert.match(readFileSync(new URL("../www/trainer.html", import.meta.url), "utf8"), /mobile-runtime\.js/);
});

test("native shell loads bundled files, expects signed updates and rolls back a failed boot", () => {
  assert.ok(existsSync("capacitor.config.json"), "mobile config is missing");
  const config = JSON.parse(readFileSync("capacitor.config.json"));
  assert.equal(config.webDir, "www");
  // Native bridge debug logs would include audio and transcripts.
  assert.equal(config.ios?.loggingBehavior ?? config.loggingBehavior, "none");
  assert.equal(config.android?.loggingBehavior ?? config.loggingBehavior, "none");
  assert.equal(config.server?.url, undefined);
  assert.match(config.plugins.LiveUpdate.publicKey, /^-----BEGIN PUBLIC KEY-----/);
  assert.ok(config.plugins.LiveUpdate.readyTimeout > 0);
  assert.ok(config.plugins.LiveUpdate.autoBlockRolledBackBundles);
});

test("the app and trainer pin the exact popup bytes in the signed bundle", () => {
  const popup = readFileSync("www/selection.html");
  assert.ok(popup.length > 0 && popup.length <= 512 * 1024);
  const digest = createHash("sha256").update(popup).digest("base64");
  assert.ok(readFileSync("www/mobile-runtime.js", "utf8").includes(digest));
  for (const page of ["index.html", "trainer.html"]) {
    assert.ok(readFileSync("www/" + page, "utf8").includes('src="/mobile-runtime.js"'));
  }
});

test("only a ready app selects a popup and rollback restores the embedded one", async () => {
  const calls = [];
  const api = { syncSelection: async input => calls.push(input) };
  const id = "a".repeat(64);
  const plugin = { ready: async () => ({ currentBundleId: id }) };
  await assert.rejects(activateBundle({ ready: async () => { throw Error("not ready"); } }, api, "digest"));
  assert.deepEqual(calls, []);
  assert.equal(await activateBundle(plugin, api, "digest"), id);
  await activateBundle({ ready: async () => ({ rollback: true, currentBundleId: null }) }, api, "embedded");
  assert.deepEqual(calls, [{ digest: "digest" }, { digest: "" }]);
  // v2 binaries predating syncSelection still need to proceed to the next update check.
  assert.equal(await activateBundle(plugin, {}, "digest"), id);
});

test("ready app only stages new signed bundles from its own release channel, and skips rollbacks", async () => {
  assert.ok(existsSync("src/updates.js"), "live update flow is missing");
  const { stageUpdate } = await import("../src/updates.js");
  const checksum = "a".repeat(64);
  const manifest = { checksum, signature: "YQ==" };
  const calls = [];
  const plugin = {
    getBlockedBundles: async () => ({ bundleIds: [] }),
    getDownloadedBundles: async () => ({ bundleIds: [] }),
    downloadBundle: async (data) => calls.push(data),
    setNextBundle: async (data) => calls.push(data),
  };
  await stageUpdate(plugin, manifest, checksum);
  await stageUpdate(plugin, { checksum }, null);
  await stageUpdate(plugin, { ...manifest, checksum: "../bad" }, null);
  await stageUpdate({ ...plugin, getBlockedBundles: async () => ({ bundleIds: [checksum] }) }, manifest, null);
  assert.deepEqual(calls, []);
  await stageUpdate(plugin, manifest, null);
  assert.deepEqual(calls, [
    { ...manifest, bundleId: checksum, url: "https://unmumble.online/mobile/v2/" + checksum + ".zip" },
    { bundleId: checksum },
  ]);
});

test("interrupted or invalid download leaves the existing app selected", async () => {
  assert.ok(existsSync("src/updates.js"), "live update flow is missing");
  const { stageUpdate } = await import("../src/updates.js");
  let selected = false;
  await assert.rejects(stageUpdate({
    getBlockedBundles: async () => ({ bundleIds: [] }),
    getDownloadedBundles: async () => ({ bundleIds: [] }),
    downloadBundle: async () => { throw Error("bad signature"); },
    setNextBundle: async () => { selected = true; },
  }, { checksum: "b".repeat(64), signature: "YQ==" }, null), /bad signature/);
  assert.equal(selected, false);
});

test("mobile navigation includes the light and dark brand assets", () => {
  for (const theme of ["light", "dark"]) assert.ok(existsSync("www/brand/unmumble-logo-" + theme + ".png"));
});

test("Android App Links cover every navigable app screen without intercepting web actions", () => {
  // Owner tools, billing and Google Play enrollment are web-only. /logout would revoke the device session on page load.
  const excluded = new Set(["/admin", "/beta", "/plans", "/logout"]);
  const pages = readdirSync("../app", { recursive: true })
    .filter(file => /(^|\/)page\.tsx$/.test(file))
    .map(file => "/" + file.replace(/\/?page\.tsx$/, ""))
    .filter(path => !excluded.has(path));
  const paths = JSON.parse(readFileSync("native/android/app-links.json"));
  assert.deepEqual(paths.sort(), [...pages, "/trainer", "/trainer.html"].sort());
});

test("generated update archive matches the public key pinned in the app", { skip: !process.env.TEST_RELEASE }, async () => {
  const { createHash, verify } = await import("node:crypto");
  const config = JSON.parse(readFileSync("capacitor.config.json"));
  const path = "release/mobile/v2/";
  assert.ok(existsSync(path + "latest.json"), "signed OTA manifest missing");
  const { checksum, signature } = JSON.parse(readFileSync(path + "latest.json"));
  const archive = readFileSync(path + checksum + ".zip");
  const { execFileSync } = await import("node:child_process");
  const popup = execFileSync("unzip", ["-p", path + checksum + ".zip", "selection.html"]);
  assert.ok(popup.equals(readFileSync("www/selection.html")), "popup differs from the release");
  assert.equal(createHash("sha256").update(archive).digest("hex"), checksum);
  assert.ok(verify("sha256", archive, config.plugins.LiveUpdate.publicKey, Buffer.from(signature, "base64")));
});

test("release contains an installable signed APK and only public update assets", { skip: !process.env.TEST_APK }, async () => {
  const { execFileSync } = await import("node:child_process");
  const apk = "release/mobile/unmumble.apk";
  assert.ok(existsSync(apk), "missing release APK");
  const entries = execFileSync("unzip", ["-Z1", apk], { encoding: "utf8" }).split("\n");
  assert.ok(entries.includes("assets/public/index.html"));
  assert.ok(entries.includes("assets/public/trainer.html"));
  const pronunciation = execFileSync("unzip", ["-p", apk, "assets/public/pronunciation.js"]);
  assert.ok(pronunciation.equals(readFileSync("native/android/pronunciation.js")));
  for (const [file, name] of [[apk, "assets/public/selection.html"], ["release/mobile/unmumble.aab", "base/assets/public/selection.html"]]) {
    assert.ok(execFileSync("unzip", ["-p", file, name]).equals(readFileSync("www/selection.html")));
  }
  assert.ok(!entries.some((entry) => /\.(pem|keystore|p12|key)$/.test(entry)));
  const runtime = execFileSync("unzip", ["-p", apk, "assets/public/mobile-runtime.js"], { encoding: "utf8" });
  assert.match(runtime, /https:\/\/unmumble\.online\/mobile\/v2\//);
  assert.doesNotMatch(runtime, /127\.0\.0\.1/);
  const cert = execFileSync("apksigner", ["verify", "--print-certs", apk], { encoding: "utf8" });
  const digest = cert.match(/Signer #1 certificate SHA-256 digest: ([a-f0-9]{64})/i)?.[1];
  assert.ok(digest, "Missing APK signing certificate");
  const statements = JSON.parse(readFileSync("../public/.well-known/assetlinks.json"));
  const { appId } = JSON.parse(readFileSync("capacitor.config.json"));
  assert.ok(statements.some(({ relation, target }) =>
    relation.includes("delegate_permission/common.handle_all_urls") &&
    target.namespace === "android_app" && target.package_name === appId &&
    target.sha256_cert_fingerprints.includes(digest.toUpperCase().match(/../g).join(":"))
  ), "App Links must trust the release signing certificate");
});
