import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

test("trainer uses one full-width media layout without redundant expand state", async () => {
  const trainer = await readFile(
    new URL("../public/trainer.html", import.meta.url),
    "utf8",
  );

  assert.doesNotMatch(trainer, /expandMediaBtn|media-expanded|setMediaExpanded|Expand player|Collapse player/);
  assert.match(trainer, /grid-template-columns: minmax\(0, 1fr\)/);
  assert.match(trainer, /grid-template-areas: "workspace" "media"/);
  assert.doesNotMatch(trainer, /id="mediaOverlay"/);
});

test("trainer has English fallbacks for localizable interface labels", async () => {
  const trainer = await readFile(
    new URL("../public/trainer.html", import.meta.url),
    "utf8",
  );

  assert.match(trainer, /<span data-i18n>Phrase example<\/span>/);
  assert.match(trainer, /aria-label="Phrase example"/);
  assert.match(trainer, /class="button-label">Previous<\/span>/);
  assert.match(trainer, /class="button-label">Save to Videos<\/span>/);
  assert.doesNotMatch(trainer, /[\u0400-\u04FF]/);
});

test("trainer primary controls expose familiar icons with accessible labels", async () => {
  const trainer = await readFile(
    new URL("../public/trainer.html", import.meta.url),
    "utf8",
  );

  assert.ok((trainer.match(/class="button-icon"/g) || []).length >= 8);
  assert.match(trainer, /class="button-label">Previous<\/span>/);
  assert.match(trainer, /aria-label="Pause playback"/);
  assert.match(trainer, /aria-label="Save current clip"/);
  // Previous/Next are icon-only; their names come from aria-label and title.
  assert.match(trainer, /\.player-nav \.button-label \{ display: none; \}/);
  assert.match(trainer, /id="prevCaptionBtn" class="player-nav ui-button"[^>]*aria-label="Previous caption" title="Previous caption"/);
  assert.match(trainer, /id="nextVideoBtn" class="player-nav ui-button"[^>]*aria-label="Next video" title="Next video"/);
});

test("trainer uses one unbroken toolbar and one stateful play pause control", async () => {
  const trainer = await readFile(
    new URL("../public/trainer.html", import.meta.url),
    "utf8",
  );

  assert.match(trainer, /id="playerControls" class="player-controls player-toolbar"/);
  assert.match(trainer, /\.player-controls \{[\s\S]*?display: flex;[\s\S]*?flex-wrap: nowrap;/);
  assert.doesNotMatch(trainer, /\.player-controls \{\s*grid-template-columns:/);
  assert.doesNotMatch(trainer, /class="control-group-label"/);
  assert.match(trainer, /id="playPauseBtn"[^>]*aria-label="Pause playback"[^>]*title="Pause playback"/);
  assert.doesNotMatch(trainer, /id="pauseBtn"/);
  assert.match(trainer, /id="slowPlaybackBtn"[^>]*aria-label="Slow playback"/);
  assert.match(trainer, /function renderPlaybackControl\(\)/);
  assert.match(trainer, /setYouglishPlayback\(playerState !== 1\)/);
  assert.match(trainer, /requestedYouglishPlayback = wantsPlayback;[\s\S]*?callWidget\(wantsPlayback \? "play" : "pause"\)/);
  assert.match(
    trainer,
    /playerState = nextState;\s*if \(nextState === 1\) \{\s*cancelPhrasePlay\(\);\s*beginCurrentYouglishRestoreAnchorClock\(\);\s*\}\s*renderPlaybackControl\(\);/,
  );
  assert.match(trainer, /Recording ready — press Play\./);
  assert.doesNotMatch(trainer, /Recording ready — press Listen\./);
});

test("trainer keeps primary controls compact across desktop and mobile", async () => {
  const trainer = await readFile(
    new URL("../public/trainer.html", import.meta.url),
    "utf8",
  );

  assert.match(trainer, /\.control-group \{\s*display: contents;/);
  assert.match(trainer, /@media \(max-width: 1099px\)[\s\S]*?\.player-controls \.player-nav \{ flex: 1 1 0; \}/);
  assert.match(trainer, /class="caption-navigation-status"/);
  assert.doesNotMatch(trainer, /id="captionNavigationHint" class="control-group-hint"/);
  // From 1100px the bar is the original single centred row; below that it splits into transport and tools rows.
  assert.match(trainer, /\.player-controls \{\s*display: flex;\s*flex-wrap: nowrap;\s*align-items: stretch;\s*justify-content: center;/);
  assert.match(trainer, /@media \(max-width: 1099px\)[\s\S]*?\.player-controls \{ flex-wrap: wrap;[\s\S]*?\.player-controls::before \{ content: ""; order: 6; flex: 0 0 100%;/);
  assert.match(trainer, /\.player-nav \{ flex: 0 0 var\(--control-md\)/);
  assert.doesNotMatch(trainer, /\.player-controls\.caption-controls-hidden/);
  assert.match(trainer, /\.example-tools \{[\s\S]*?display: flex;[\s\S]*?flex-wrap: wrap;/);
});

test("trainer controls use one polished visual system", async () => {
  const trainer = await readFile(
    new URL("../public/trainer.html", import.meta.url),
    "utf8",
  );

  // Every button in the page body is the shared kit button (public/ui.css), never a bespoke one.
  const body = trainer.slice(trainer.indexOf("<main"), trainer.indexOf("</main>"));
  const buttons = [...body.matchAll(/<button\b[^>]*>/g)].map(match => match[0]);
  assert.ok(buttons.length >= 20);
  for (const tag of buttons) assert.match(tag, /\bui-button\b/, `bespoke button: ${tag}`);

  // One primary action on the screen (Play); Save to Videos and Save clip are neutral secondary buttons.
  assert.match(trainer, /id="playPauseBtn" class="player-play ui-button ui-button--primary"/);
  assert.match(trainer, /id="watchFullVideoBtn" class="media-full-video-btn ui-button"/);
  assert.equal(buttons.filter(tag => /\bui-button--primary\b/.test(tag)).length, 1);
  assert.match(trainer, /id="saveExampleBtn" class="save-example-btn ui-button"/);
  assert.match(trainer, /data-source="youglish"/);
  assert.match(trainer, /class="ui-button ui-button--ghost" type="button" data-example-mode="saved"/);

  // Toggles (Repeat, Slow, source and example segments) share the kit's soft pressed look through aria-pressed;
  // a saved clip mirrors it.
  const kit = await readFile(new URL("../public/ui.css", import.meta.url), "utf8");
  assert.match(
    kit,
    /\.ui-button\[aria-pressed="true"\]:not\(:disabled\) \{[\s\S]*?--ui-bg: var\(--color-interactive-soft-hover\);[\s\S]*?--ui-border: var\(--color-interactive\);[\s\S]*?--ui-shadow: inset 0 0 0 1px var\(--color-interactive\);/,
  );
  assert.match(
    trainer,
    /\.save-example-btn\.saved \{[\s\S]*?--ui-bg: var\(--color-interactive-soft-hover\);[\s\S]*?--ui-shadow: inset 0 0 0 1px var\(--color-interactive\);/,
  );
  assert.match(trainer, /id="slowPlaybackBtn" class="slow-playback-btn ui-button"/);
  assert.match(trainer, /id="repeatCaptionBtn" class="ui-button"/);
  assert.match(
    trainer,
    /\.segmented \{[\s\S]*?border: 1px solid var\(--color-border\);[\s\S]*?background: var\(--color-surface-subtle\);/,
  );
  assert.match(trainer, /\.control-select \{[\s\S]*?position: relative;/);
  assert.doesNotMatch(trainer, /\.control-select::after/);
  assert.match(trainer, /class="ui-select ui-select--control" aria-label="Accent"/);
  assert.match(kit, /\.ui-select--control \{[\s\S]*?border-color: var\(--color-button-border\);/);
  assert.match(kit, /\.ui-button \{[\s\S]*?--ui-border: var\(--color-button-border\);/);
  assert.match(trainer, /\.save-example-btn\.saved \.button-icon svg \{ fill: currentcolor; \}/);
  assert.match(trainer, /\.player-play \.button-icon svg \{ fill: currentcolor; \}/);
  assert.match(
    trainer,
    /@media \(max-width: 1099px\)[\s\S]*?\.control-select \.ui-select \{ min-width: 0; padding: 0 26px 0 12px; font-size: 13px; \}/,
  );
});

test("Play/Pause is icon-only everywhere and Slow is icon-only on phones", async () => {
  const trainer = await readFile(
    new URL("../public/trainer.html", import.meta.url),
    "utf8",
  );

  const play = trainer.match(/<button id="playPauseBtn"[\s\S]*?<\/button>/)[0];
  assert.match(play, /aria-label="Pause playback" title="Pause playback"/);
  assert.doesNotMatch(play, /button-label/, "the name comes from aria-label and title");
  assert.match(trainer, /setButtonIcon\(el\.playPauseBtn, isPlaying \? "pause" : "play"\);/);
  assert.match(trainer, /el\.playPauseBtn\.setAttribute\("aria-label", accessibleLabel\);\s*el\.playPauseBtn\.title = accessibleLabel;/);
  assert.doesNotMatch(trainer, /setButtonLabel\(el\.playPauseBtn|function setButton\(/);
  assert.match(trainer, /\.player-controls \.player-play \{ min-width: 68px; padding: 0 20px; \}/);
  // Slow keeps aria-label/title and its pressed ring; only the visible word goes away on phones.
  assert.match(trainer, /id="slowPlaybackBtn" class="slow-playback-btn ui-button" type="button" aria-label="Slow playback" title="Slow playback"/);
  assert.match(trainer, /@media \(max-width: 760px\) \{[\s\S]*?\.slow-playback-btn \.button-label \{ display: none; \}/);
  // Row 2 (Replay, Repeat, accent, Slow) stays on one line; the narrowest phones keep only icons for Replay and Repeat.
  assert.match(trainer, /@media \(max-width: 359px\) \{\s*#replayBtn \.button-label, #repeatCaptionBtn \.button-label \{ display: none; \}/);
});
