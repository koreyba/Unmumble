import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { JSDOM } from "jsdom";

test("caption controls are visible only for YouGlish", async () => {
  const trainer = await readFile(
    new URL("../public/trainer.html", import.meta.url),
    "utf8",
  );

  assert.match(trainer, /id="captionNavigation" role="group" aria-label="Caption navigation"/);
  assert.match(trainer, /id="captionNavigationHint" class="caption-navigation-status"/);
  assert.match(trainer, /const captionsAvailable = state\.source === "youglish";/);
  assert.match(trainer, /el\.captionNavigation\.hidden = !captionsAvailable;/);
  assert.match(trainer, /el\.captionNavigationHint\.hidden = !captionsAvailable;/);
  assert.match(trainer, /el\.repeatCaptionBtn\.hidden = !captionsAvailable;/);
});

test("example filters and video actions are labeled and respect provider availability", async () => {
  const trainer = await readFile(
    new URL("../public/trainer.html", import.meta.url),
    "utf8",
  );

  assert.match(trainer, /data-example-mode="all" aria-label="All examples" title="All examples"/);
  assert.match(trainer, /data-example-mode="saved" aria-label="Saved examples" title="Saved examples"/);
  assert.doesNotMatch(trainer, /aria-label="Random order"/);
  assert.doesNotMatch(trainer, /aria-label="Ordered"/);
  assert.match(trainer, /id="watchFullVideoBtn"[^>]*aria-label="Save to Videos"[^>]*title="Save to Videos"/);
  const layout = await readFile(new URL("../public/practice-focus.css", import.meta.url), "utf8");
  assert.match(layout, /body \.focus-action \{[^}]*min-width: 44px;[^}]*min-height: 44px;/);
  const ui = await readFile(new URL("../public/ui.css", import.meta.url), "utf8");
  assert.match(ui, /@media \(max-width: 760px\), \(pointer: coarse\) \{\s*\.ui-button--sm \{ --ui-height: var\(--control-md\); \}/);
  assert.match(await readFile(new URL("../public/app-theme.css", import.meta.url), "utf8"), /\[hidden\] \{ display: none !important; \}/);
  assert.match(trainer, /const validYouTubeVideo = isYouGlish && \/\^\[A-Za-z0-9_-\]\{11\}\$\//);
  assert.match(trainer, /const canSaveVideo = validYouTubeVideo && Boolean\(currentYouglishRestoreQuery\);/);
  assert.match(trainer, /button\.hidden = videosLocked \|\| fullVideoMode \|\| !canSaveVideo;/);
});

test("YouGlish repeat keeps one stable widget instance", async () => {
  const trainer = await readFile(
    new URL("../public/trainer.html", import.meta.url),
    "utf8",
  );

  assert.match(trainer, /id="youglishWidgetHost"[\s\S]*?id="yg-widget-0"/);
  assert.match(trainer, /new YG\.Widget\("yg-widget-0", \{\s*components: 128,/);
  assert.doesNotMatch(trainer, /widget\.close\(\)/);
  assert.doesNotMatch(trainer, /host\.replaceChildren\(mount\)/);
  assert.doesNotMatch(trainer, /recreateYouglishWidget/);
  assert.doesNotMatch(trainer, /repeatResolvePending|fetchRepeatResolution/, "Repeat must not re-fetch the caption through the widget");
  assert.doesNotMatch(trainer, /components: 0/);
  assert.doesNotMatch(trainer, /components: 68/);
});

test("trainer owns a compact YouGlish accent selector and slow toggle", async () => {
  const trainer = await readFile(
    new URL("../public/trainer.html", import.meta.url),
    "utf8",
  );

  const doc = JSDOM.fragment(trainer);
  assert.ok(doc.querySelector("#practiceSettings #accentControl > #accentSelect"));
  assert.ok(doc.querySelector("#playerControls > #slowPlaybackBtn"));
  assert.match(trainer, /id="accentSelect"[^>]*aria-label="Accent"/);
  assert.match(trainer, /<option data-i18n value="">All<\/option>/);
  assert.match(trainer, /<option value="us">US<\/option>/);
  assert.match(trainer, /<option value="uk">UK<\/option>/);
  assert.match(trainer, /<option value="aus">AUS<\/option>/);
  assert.match(trainer, /\["us", "uk", "aus", ""\]\.includes\(s\.accent\)/);
  assert.match(trainer, /el\.accentControl\.hidden = tatoeba \|\| fullVideoMode \|\| !hasAccents;/);
  assert.match(trainer, /el\.accentSelect\.addEventListener\("change"/);
  assert.match(trainer, /id="slowPlaybackBtn"[^>]*aria-label="Slow playback"[^>]*aria-pressed="false"/);
  assert.match(trainer, /el\.slowPlaybackBtn\.addEventListener\("click"/);
  assert.match(trainer, /setSpeed\(Number\(state\.speed\) === 0\.75 \? 1 : 0\.75\)/);
  assert.doesNotMatch(trainer, /id="accentSwitch"/);
  assert.doesNotMatch(trainer, /id="speedSelect"/);
});
