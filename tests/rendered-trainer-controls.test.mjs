import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

test("caption controls are visible only for YouGlish", async () => {
  const trainer = await readFile(
    new URL("../public/trainer.html", import.meta.url),
    "utf8",
  );

  assert.match(trainer, /id="captionNavigation" class="control-group caption-navigation"/);
  assert.match(trainer, /id="captionNavigationHint" class="caption-navigation-status"/);
  assert.match(trainer, /const captionsAvailable = state\.source === "youglish";/);
  assert.match(trainer, /el\.captionNavigation\.hidden = !captionsAvailable;/);
  assert.match(trainer, /el\.captionNavigationHint\.hidden = !captionsAvailable;/);
  assert.match(trainer, /el\.repeatCaptionBtn\.hidden = !captionsAvailable;/);
});

test("mobile example controls align to two columns and collapse Tatoeba actions", async () => {
  const trainer = await readFile(
    new URL("../public/trainer.html", import.meta.url),
    "utf8",
  );

  assert.match(trainer, /data-example-mode="all" aria-label="All examples" title="All examples"/);
  assert.match(trainer, /data-example-mode="saved" aria-label="Saved examples" title="Saved examples"/);
  assert.doesNotMatch(trainer, /aria-label="Random order"/);
  assert.doesNotMatch(trainer, /aria-label="Ordered"/);
  assert.match(trainer, /id="watchFullVideoBtn"[^>]*aria-label="Save to Videos"[^>]*title="Save to Videos"/);
  // 44px touch targets come from the kit's md button; small buttons are promoted on touch screens.
  assert.match(trainer, /\.player-controls \.ui-button \{[\s\S]*?min-width: var\(--control-md\);/);
  const ui = await readFile(new URL("../public/ui.css", import.meta.url), "utf8");
  assert.match(ui, /@media \(max-width: 760px\), \(pointer: coarse\) \{\s*\.ui-button--sm \{ --ui-height: var\(--control-md\); \}/);
  assert.match(trainer, /\.segmented \.ui-button \{\s*flex: 1 0 auto;/);
  // Wider screens: one wrapping row. Phones: All|Saved, then Save clip and Save to Videos side by side;
  // Save to Videos simply disappears (hidden) when there is nothing to continue and Save clip takes the row.
  assert.match(
    trainer,
    /\.example-tools \{[\s\S]*?display: flex;[\s\S]*?flex-wrap: wrap;[\s\S]*?\.example-settings \{ flex: 0 0 auto; \}/,
  );
  assert.match(
    trainer,
    /@media \(max-width: 560px\) \{\s*\.example-tools \{ display: grid;[\s\S]*?\.example-actions \{ display: contents; \}\s*\.example-actions \.ui-button \{ min-width: 0; padding: 0 10px; gap: 6px; \}/,
  );
  assert.match(await readFile(new URL("../public/app-theme.css", import.meta.url), "utf8"), /\[hidden\] \{ display: none !important; \}/);
  assert.match(trainer, /const validYouTubeVideo = isYouGlish && \/\^\[A-Za-z0-9_-\]\{11\}\$\//);
  assert.match(trainer, /const canSaveVideo = validYouTubeVideo && Boolean\(currentYouglishRestoreQuery\);/);
  assert.match(trainer, /button\.hidden = videosLocked \|\| fullVideoMode \|\| !canSaveVideo;/);
});

test("saved example button names the remove action", async () => {
  const trainer = await readFile(
    new URL("../public/trainer.html", import.meta.url),
    "utf8",
  );

  assert.match(
    trainer,
    /setButtonLabel\(el\.saveExampleBtn, saved \? `Remove \$\{itemLabel\}` : `Save \$\{itemLabel\}`\)/,
  );
  assert.doesNotMatch(trainer, /setButtonLabel\(el\.saveExampleBtn, saved \? "Saved"/);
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

  const controls = trainer.indexOf('id="playerControls"');
  const accent = trainer.indexOf('id="accentControl"');
  const slow = trainer.indexOf('id="slowPlaybackBtn"');
  assert.ok(controls < accent && accent < slow);
  assert.match(trainer, /id="accentSelect"[^>]*aria-label="Accent"/);
  assert.match(trainer, /<option data-i18n value="">All<\/option>/);
  assert.match(trainer, /<option value="us">US<\/option>/);
  assert.match(trainer, /<option value="uk">UK<\/option>/);
  assert.match(trainer, /<option value="aus">AUS<\/option>/);
  assert.match(trainer, /\["us", "uk", "aus", ""\]\.includes\(s\.accent\)/);
  assert.match(trainer, /el\.accentControl\.hidden = tatoeba \|\| fullVideoMode;/);
  assert.match(trainer, /el\.accentSelect\.addEventListener\("change"/);
  assert.match(trainer, /id="slowPlaybackBtn"[^>]*aria-label="Slow playback"[^>]*aria-pressed="false"/);
  assert.match(trainer, /el\.slowPlaybackBtn\.addEventListener\("click"/);
  assert.match(trainer, /setSpeed\(Number\(state\.speed\) === 0\.75 \? 1 : 0\.75\)/);
  assert.doesNotMatch(trainer, /id="accentSwitch"/);
  assert.doesNotMatch(trainer, /id="speedSelect"/);
});
