import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import test from "node:test";
import { parse } from "parse5";
import { trainerSource } from "../../scripts/trainer-bundle.mjs";

const packaged = name => readFileSync(new URL("../www/" + name, import.meta.url));
const html = packaged("trainer.html").toString();

test("offline Trainer ships the shared engine, local entry points, lazy assets and all dictionaries", async () => {
  const assets = new Set(["index.html", "mobile-runtime.js", "trainer-core.js", "trainer-media.js",
    "practice-tour.css", "focus-theme.css", "brand/unmumble-logo-light.png", "brand/unmumble-logo-dark.png"]);
  function inspect(node) {
    for (const attr of node.attrs || []) {
      if (attr.name !== "src" && !(node.tagName === "link" && attr.name === "href")) continue;
      assert.match(attr.value, /^\/(?!\/)/);
      assets.add(attr.value.slice(1).split("?")[0]);
    }
    node.childNodes?.forEach(inspect);
  }
  inspect(parse(html));
  for (const [, path] of html.matchAll(/(?:import\(|from\s+)["']\/([^"']+)["']/g)) assets.add(path);
  for (const name of readdirSync(new URL("../../locales/", import.meta.url))) {
    assert.deepEqual(packaged("locales/" + name), readFileSync(new URL("../../locales/" + name, import.meta.url)));
  }
  for (const asset of assets) assert.ok(packaged(asset).length > 0, asset);
  assert.equal(packaged("trainer-core.js").toString(), await trainerSource());
  assert.doesNotMatch(html, /feedback-widget\.|manifest\.webmanifest|trainer-labels\.js|viewport-fit=cover/);
});

test("mobile runtime precedes language setup and media stays blocked before startup", () => {
  let previous = -1;
  for (const resource of ["/mobile-runtime.js", "/interface-language.js", "/trainer-core.js",
    "/practice-focus.js", "window.unmumbleMediaBlocked = true", "/trainer-media.js", "window.UnmumbleTrainer"]) {
    const index = html.indexOf(resource);
    assert.ok(index > previous, resource);
    previous = index;
  }
});

test("mobile slots tolerate attribute changes and reject missing, repeated or late hooks", async () => {
  const { mobileTrainer } = await import("../scripts/trainer-document.mjs");
  const source = readFileSync(new URL("../../public/trainer.html", import.meta.url), "utf8");
  const varied = source.replace('src="/trainer-labels.js"', 'data-other="true" src="/trainer-labels.js"');
  assert.equal(mobileTrainer(varied), html);
  for (const slot of ["viewport", "manifest", "feedback-style", "runtime", "feedback-script", "media", "startup"]) {
    const marker = "<!-- mobile:" + slot + " -->";
    assert.throws(() => mobileTrainer(source.replace(marker, "")), /slot/);
    assert.throws(() => mobileTrainer(source + marker), /slot/);
  }
  const startup = "<!-- mobile:startup -->";
  assert.throws(() => mobileTrainer(startup + source.replace(startup, "")), /order/);
});

test("mobile packaging checks local linked resources, including paths with cache keys", async () => {
  const { trainerAssets } = await import("../scripts/trainer-document.mjs");
  const missing = html.replace("/favicon.svg?v=9", "/missing.svg?v=2");
  assert.ok(trainerAssets(missing).has("missing.svg"));
  for (const path of ["https://example.org/icon.svg", "//example.org/icon.svg", "/../other"]) {
    assert.throws(() => trainerAssets(html.replace("/favicon.svg", path)), /local/);
  }
  assert.throws(() => trainerAssets(html + '<script src="/trainer-core.js"></script>'), /trainer-core/);
  assert.throws(() => trainerAssets(html.replace("/trainer-core.js", "/other.js")), /trainer-core/);
});
