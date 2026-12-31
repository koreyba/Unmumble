import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { trainerSource } from "../scripts/trainer-bundle.mjs";

test("the built site serves the current standalone Trainer engine before inline startup", async () => {
  const [html, script, expected] = await Promise.all([
    readFile(new URL("../dist/client/trainer.html", import.meta.url), "utf8"),
    readFile(new URL("../dist/client/trainer-core.js", import.meta.url), "utf8"),
    trainerSource(),
  ]);
  assert.equal(script, expected);
  const tag = '<script src="/trainer-core.js"></script>';
  const position = html.indexOf(tag);
  assert.ok(position >= 0 && position < html.indexOf("window.UnmumbleTrainer"));
  assert.equal(position, html.lastIndexOf(tag));
});
