import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

test("trainer can switch between Tatoeba and YouGlish", async () => {
  const trainer = await readFile(
    new URL("../public/trainer.html", import.meta.url),
    "utf8",
  );
  const tatoebaRoute = await readFile(
    new URL("../app/api/tatoeba/route.ts", import.meta.url),
    "utf8",
  );
  const audioRoute = await readFile(
    new URL("../app/api/tatoeba/audio/route.ts", import.meta.url),
    "utf8",
  );

  assert.match(trainer, /id="sourceSwitch"/);
  assert.match(trainer, /data-source="tatoeba"/);
  assert.match(trainer, /data-source="youglish"/);
  assert.match(trainer, /id="tatoebaAudio"/);
  assert.match(trainer, /fetch\(`https:\/\/api\.tatoeba\.org\/v1\/sentences\?/);
  assert.match(trainer, /tatoebaAudio\.src = `https:\/\/api\.tatoeba\.org\/v1\/audios\//);
  assert.match(trainer, /<script src="\/caption-navigation\.js"><\/script>/);
  assert.match(trainer, /signal: controller\.signal/);
  assert.match(tatoebaRoute, /https:\/\/api\.tatoeba\.org\/v1\/sentences/);
  assert.match(tatoebaRoute, /cacheTtl: 300/);
  assert.match(audioRoute, /https:\/\/api\.tatoeba\.org\/v1\/audios\/\$\{id\}\/file/);
});

test("trainer defaults to YouGlish provider instead of Tatoeba", async () => {
  const trainer = await readFile(
    new URL("../public/trainer.html", import.meta.url),
    "utf8",
  );

  // DEFAULT_STATE sets source to youglish
  assert.match(trainer, /const DEFAULT_STATE = \{[\s\S]*?source:\s*"youglish"/);

  // normalizeState fallback sets source to youglish
  assert.match(trainer, /s\.source = \["tatoeba",\s*"youglish"\]\.includes\(s\.source\)\s*\?\s*s\.source\s*:\s*"youglish"/);
});

test("caption navigation is ready before the first YouGlish caption callback", async () => {
  const trainer = await readFile(
    new URL("../public/trainer.html", import.meta.url),
    "utf8",
  );
  const helperTag = '<script src="/caption-navigation.js"></script>';
  const inlineController = '<script>\n    "use strict";';
  const helperIndex = trainer.indexOf(helperTag);
  const controllerIndex = trainer.indexOf(inlineController);

  assert.ok(helperIndex >= 0, "the caption helper must be loaded");
  assert.ok(controllerIndex > helperIndex, "the helper must load before the trainer controller");
});
