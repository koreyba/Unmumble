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
