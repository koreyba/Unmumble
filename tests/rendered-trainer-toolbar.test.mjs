import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { JSDOM } from "jsdom";

test("trainer uses one full-width media layout without redundant expand state", async () => {
  const trainer = await readFile(
    new URL("../public/trainer.html", import.meta.url),
    "utf8",
  );

  assert.doesNotMatch(trainer, /expandMediaBtn|media-expanded|setMediaExpanded|Expand player|Collapse player/);
  assert.doesNotMatch(trainer, /id="mediaOverlay"/);
});

test("trainer has English fallbacks for localizable interface labels", async () => {
  const trainer = await readFile(
    new URL("../public/trainer.html", import.meta.url),
    "utf8",
  );

  assert.match(trainer, /<span data-i18n>Source<\/span>/);
  assert.match(trainer, /aria-label="Phrase example"/);
  assert.match(trainer, /aria-label="Previous caption"/);
  assert.match(trainer, /class="button-label">Save to Videos<\/span>/);
  assert.doesNotMatch(trainer, /[\u0400-\u04FF]/);
});

test("the initial toolbar and caption navigation expose labeled actions in playback order", async () => {
  const html = await readFile(new URL("../public/trainer.html", import.meta.url), "utf8");
  const doc = JSDOM.fragment(html);
  const controls = doc.querySelectorAll("#playerControls > button");
  assert.deepEqual(Array.from(controls, button => button.id), [
    "slowPlaybackBtn", "replayBtn", "prevVideoBtn", "playPauseBtn",
    "nextVideoBtn", "repeatCaptionBtn", "saveExampleBtn",
  ]);
  const captions = doc.querySelectorAll("#captionNavigation > button");
  assert.deepEqual(Array.from(captions, button => button.id), ["prevCaptionBtn", "nextCaptionBtn"]);
  for (const button of [...controls, ...captions, doc.querySelector("#backBtn")]) {
    assert.ok(button.classList.contains("focus-action"), button.id);
    assert.ok(button.title, button.id);
    assert.equal(button.getAttribute("aria-label"), button.title, button.id);
    if (button.id !== "slowPlaybackBtn") assert.ok(button.querySelector('[aria-hidden="true"] svg'), button.id);
  }
  assert.equal(doc.querySelector("#saveExampleBtn").title, "Save current clip");
  assert.equal(doc.querySelector("#prevCaptionBtn").title, "Previous caption");
  assert.equal(doc.querySelector("#nextVideoBtn").title, "Next video");
});

test("trainer uses one unbroken toolbar and one stateful play pause control", async () => {
  const trainer = await readFile(
    new URL("../public/trainer.html", import.meta.url),
    "utf8",
  );

  const layout = await readFile(new URL("../public/practice-focus.css", import.meta.url), "utf8");
  assert.match(layout, /#playerControls \{[^}]*display: flex;[^}]*flex-wrap: nowrap;/);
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

test("the trainer uses shared controls with a single primary action", async () => {
  const html = await readFile(new URL("../public/trainer.html", import.meta.url), "utf8");
  const doc = JSDOM.fragment(html);
  const buttons = doc.querySelectorAll("main button, #practiceSettings button");
  for (const button of buttons) assert.ok(button.matches(".ui-button, .focus-action"), button.outerHTML);
  assert.deepEqual(Array.from(doc.querySelectorAll("main .ui-button--primary"), el => el.id), ["playPauseBtn"]);
  for (const id of ["watchFullVideoBtn", "saveExampleBtn", "slowPlaybackBtn", "repeatCaptionBtn"]) {
    assert.ok(doc.querySelector("#" + id + ".ui-button.focus-action"));
  }
  assert.ok(doc.querySelector("#accentSelect.ui-select.ui-select--control"));
  assert.ok(doc.querySelector('#practiceSettings .ui-button[data-source="youglish"]'));
  assert.ok(doc.querySelector('#practiceSettings .ui-button[data-example-mode="saved"]'));
  const layout = await readFile(new URL("../public/practice-focus.css", import.meta.url), "utf8");
  assert.match(layout, /#saveExampleBtn\.saved, #playerControls \[aria-pressed="true"\] \{[^}]*color: var\(--accent-ink\)/);
  assert.match(layout, /#playPauseBtn svg, #saveExampleBtn\.saved svg,[^{]*\{ fill: currentColor; \}/);
});

test("Play/Pause is icon-only and speed shows the active rate", async () => {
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
  const speed = JSDOM.fragment(trainer).querySelector("#slowPlaybackBtn");
  assert.equal(speed.title, "Slow playback");
  assert.equal(speed.querySelector(".normal-rate").textContent, "1×");
  assert.equal(speed.querySelector(".slow-rate").textContent, "0.75×");
});
