import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, existsSync } from "node:fs";

test("mobile build produces the local entry point and trainer assets", () => {
  for (const name of ["index.html", "trainer.html", "theme-controller.js", "caption-navigation.js", "favicon.svg"]) {
    assert.ok(existsSync(new URL("../www/" + name, import.meta.url)), "missing " + name);
  }
  assert.match(readFileSync(new URL("../www/trainer.html", import.meta.url), "utf8"), /mobile-runtime\.js/);
});

test("native shell loads bundled files, expects signed updates and rolls back a failed boot", () => {
  assert.ok(existsSync("capacitor.config.json"), "mobile config is missing");
  const config = JSON.parse(readFileSync("capacitor.config.json"));
  assert.equal(config.webDir, "www");
  assert.equal(config.server?.url, undefined);
  assert.match(config.plugins.LiveUpdate.publicKey, /^-----BEGIN PUBLIC KEY-----/);
  assert.ok(config.plugins.LiveUpdate.readyTimeout > 0);
  assert.ok(config.plugins.LiveUpdate.autoBlockRolledBackBundles);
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

test("generated update archive matches the public key pinned in the app", { skip: !process.env.TEST_RELEASE }, async () => {
  const { createHash, verify } = await import("node:crypto");
  const config = JSON.parse(readFileSync("capacitor.config.json"));
  const path = "release/mobile/v2/";
  assert.ok(existsSync(path + "latest.json"), "signed OTA manifest missing");
  const { checksum, signature } = JSON.parse(readFileSync(path + "latest.json"));
  const archive = readFileSync(path + checksum + ".zip");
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
  assert.ok(!entries.some((entry) => /\.(pem|keystore|p12|key)$/.test(entry)));
  const runtime = execFileSync("unzip", ["-p", apk, "assets/public/mobile-runtime.js"], { encoding: "utf8" });
  assert.match(runtime, /https:\/\/unmumble\.online\/mobile\/v2\//);
  assert.doesNotMatch(runtime, /127\.0\.0\.1/);
  execFileSync("apksigner", ["verify", apk]);
});
