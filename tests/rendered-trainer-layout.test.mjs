import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

test("mobile trainer puts example choices and captions before controls and media", async () => {
  const trainer = await readFile(
    new URL("../public/trainer.html", import.meta.url),
    "utf8",
  );

  assert.match(
    trainer,
    /\.learning-workspace \{[\s\S]*?display: flex;[\s\S]*?flex-direction: column;/,
  );
  assert.match(
    trainer,
    /@media \(max-width: 760px\)[\s\S]*?\.source-row \{ order: 1; \}[\s\S]*?\.example-tools \{ order: 2; \}[\s\S]*?\.caption-box \{ order: 4;[\s\S]*?\.player-controls \{ order: 8; \}/,
  );
});

test("trainer is one full-width column with the controls above the video", async () => {
  const trainer = await readFile(
    new URL("../public/trainer.html", import.meta.url),
    "utf8",
  );

  // DOM order: workspace (source, choices, captions, controls) first, media second.
  const source = trainer.indexOf('id="sourceSwitch"');
  const choices = trainer.indexOf('id="exampleTools"');
  const captions = trainer.indexOf('class="caption-box"');
  const controls = trainer.indexOf('id="playerControls"');
  const saveClip = trainer.indexOf('id="saveExampleBtn"');
  const watchFullVideo = trainer.indexOf('id="watchFullVideoBtn"');
  const media = trainer.indexOf('class="media-panel ui-card"');
  const mediaFrame = trainer.indexOf('id="mediaFrameSlot"');

  assert.ok(source < choices && choices < saveClip && saveClip < watchFullVideo);
  assert.ok(watchFullVideo < captions && captions < controls && controls < media);
  assert.ok(media < mediaFrame);

  // One column at every width, both cards on the full page width (.app is 1240px at most).
  assert.match(
    trainer,
    /\.trainer-stage \{[\s\S]*?grid-template-columns: minmax\(0, 1fr\);[\s\S]*?grid-template-areas: "workspace" "media";/,
  );
  assert.match(trainer, /\.app \{\s*width: min\(1240px, 100%\);\s*margin: 0 auto;/);
  // No side-by-side layout, no narrower centred column, no viewport-height sizing of the cards.
  assert.doesNotMatch(trainer, /grid-template-areas: "media workspace"|minmax\(0, 3fr\)|position: sticky;/);
  assert.doesNotMatch(trainer, /--trainer-column|--trainer-chrome|--trainer-video-ratio|100dvh|justify-self: center/);
  assert.doesNotMatch(trainer, /\.media-panel \{[^}]*(?<![-\w])width:/);
  // The old sticky band is gone, and body must not become a scroll container (it would break the sticky navigation).
  assert.doesNotMatch(trainer, /sticky-stage/);
  assert.doesNotMatch(trainer, /body \{[^}]*overflow-x: hidden/);
});

test("phones get a compact workspace: paired example buttons, hint on the label line, tight padding", async () => {
  const trainer = await readFile(
    new URL("../public/trainer.html", import.meta.url),
    "utf8",
  );

  const phones = trainer.match(/@media \(max-width: 560px\) \{\s*\.app \{ padding-left: 8px; padding-right: 8px; \}[\s\S]*?\n    \}/)?.[0] || "";
  assert.match(phones, /\.viewer-header \{ gap: 10px; padding: 6px 0; \}/);
  assert.match(phones, /\.learning-workspace \{ padding: 8px; gap: 8px; \}/);
  assert.match(phones, /\.source-row \{ padding-bottom: 0; border-bottom: 0; \}/);
  assert.match(phones, /\.caption-label \{ flex-wrap: nowrap; margin-bottom: 4px; \}/);
  assert.match(phones, /text-overflow: ellipsis; white-space: nowrap;/);
  // All|Saved on its own row; Save clip and Save to Videos share the next one in two equal columns.
  assert.match(
    trainer,
    /@media \(max-width: 560px\) \{\s*\.example-tools \{ display: grid; grid-template-columns: repeat\(2, minmax\(0, 1fr\)\); gap: 8px; \}\s*\.example-settings \{ grid-column: 1 \/ -1; \}/,
  );
  assert.match(trainer, /\.example-actions:has\(#watchFullVideoBtn\[hidden\]\) #saveExampleBtn \{ grid-column: 1 \/ -1; \}/);
  assert.match(trainer, /@media \(max-width: 374px\) \{\s*\.example-tools \{ grid-template-columns: minmax\(0, 1fr\) minmax\(0, 1\.3fr\); \}/);
});

test("the hidden phrase-list panel is gone and provider terms stay visible in a small footer", async () => {
  const trainer = await readFile(
    new URL("../public/trainer.html", import.meta.url),
    "utf8",
  );

  assert.doesNotMatch(trainer, /viewer-mode|id="currentSection"|id="phraseList"|id="randomBtn"|id="addPhraseBtn"|id="exportBtn"|id="importBtn"|id="stateMessage"|id="tagFilter"/);
  assert.doesNotMatch(trainer, /function (renderList|renderCurrent|randomUndone|addCustom|exportState|importState|choosePhrase)\b/);
  assert.doesNotMatch(trainer, /full-video-mode footer/, "the footer must stay visible in Full Video mode");
  assert.match(
    trainer,
    /<footer class="trainer-footer">\s*<a data-i18n href="https:\/\/www\.youtube\.com\/t\/terms"[^>]*>YouTube Terms of Service<\/a>\s*<a data-i18n href="https:\/\/policies\.google\.com\/privacy"[^>]*>Google Privacy Policy<\/a>\s*<\/footer>/,
  );
  assert.match(trainer, /\.trainer-footer a \{[\s\S]*?min-height: var\(--control-md\);[\s\S]*?color: var\(--color-text-secondary\);/);
});

test("trainer copy says clip for videos and example for Tatoeba, and captions are not a live region", async () => {
  const trainer = await readFile(
    new URL("../public/trainer.html", import.meta.url),
    "utf8",
  );

  assert.match(trainer, /const itemLabel = state\.source === "tatoeba" \? "example" : "clip";\s*const mediaLabel = state\.source === "tatoeba" \? "Example" : "Clip";/);
  assert.match(trainer, /`\$\{mediaLabel\} saved; phrase added to To Learn\.`/);
  assert.match(trainer, /`Adding phrase to To Learn and saving \$\{itemLabel\}…`/);
  assert.match(trainer, /`Saving \$\{itemLabel\}…`/);
  assert.match(trainer, /Saved example \{current\}.*current: savedExampleIndex \+ 1/);
  assert.match(trainer, /Saved clip \{current\}[\s\S]*?current: savedExampleIndex \+ 1/);
  assert.doesNotMatch(trainer, /Saved track|Track saved|Saving video|Video saved|Save current example"[^>]*disabled/);
  assert.match(trainer, /<span data-i18n>Tap or click a word, or select a phrase<\/span>/);
  assert.doesNotMatch(trainer, /click a word or select a phrase/);
  // Every caption change would be announced; only status/message regions are live.
  assert.match(trainer, /<div class="caption-box">/);
  assert.doesNotMatch(trainer, /class="caption-box"[^>]*aria-live/);
  assert.match(trainer, /<output id="translationResult" class="translation-result"/);
  assert.match(trainer, /<output id="lineTranslation"/);
  assert.match(trainer, /<output id="translationFeedback"/);
  assert.match(trainer, /id="exampleMessage" class="example-message" role="status"/);
  assert.match(trainer, /id="selectionMessage" class="selection-message" role="status"/);
});

test("Save clip works for a phrase outside the library and Back falls back to the Library", async () => {
  const trainer = await readFile(
    new URL("../public/trainer.html", import.meta.url),
    "utf8",
  );

  assert.match(trainer, /el\.saveExampleBtn\.disabled = !currentExternalId \|\| saveExampleBusy \|\| Boolean\(saved && !isAuthenticated\);/);
  assert.doesNotMatch(trainer, /learningPhrase|To save examples, first add the phrase to To Learn/);
  assert.match(trainer, /async function addViewerPhraseToLearn\(\)/);
  assert.match(trainer, /if \(!VIEWER_PHRASE_ID\) \{\s*showExampleMessage\(`Adding phrase to To Learn and saving \$\{itemLabel\}…`\);/);
  const backAction = trainer.match(/el\.backBtn\.addEventListener\("click", \(\) => \{([\s\S]*?)\n    \}\);/)?.[1] || "";
  assert.match(backAction, /if \(fullVideoMode && .*?\) \{\s*window\.location\.href = "\/videos";/);
  assert.match(backAction, /if \(history\.length > 1\) history\.back\(\);\s*else window\.location\.href = "\/library";/);
});

test("trainer renders a prominent non-blocking restoring banner inside the video", async () => {
  const trainer = await readFile(
    new URL("../public/trainer.html", import.meta.url),
    "utf8",
  );

  assert.match(
    trainer,
    /\.status:not\(\.error\),\s*\.caption-navigation-status \{ display: none; \}/,
  );
  assert.match(trainer, /\.widget-frame \{[\s\S]*?position: relative;/);
  assert.match(
    trainer,
    /\.video-restore-banner \{[^}]*position: absolute;[^}]*pointer-events: none;[^}]*font-size: clamp\(/,
  );
  assert.match(trainer, /\.video-restore-banner\[hidden\] \{ display: none; \}/);
  assert.match(trainer, /<output data-i18n id="status" class="status" aria-live="polite">/);
  assert.match(
    trainer,
    /id="widgetFrame"[\s\S]*?<output data-i18n id="fullVideoRestoreStatus" class="video-restore-banner" aria-live="polite" hidden>/,
  );
  assert.doesNotMatch(trainer, /class="media-label">Media<\/div>/);
});

test("mobile trainer places media directly after the shared toolbar", async () => {
  const trainer = await readFile(
    new URL("../public/trainer.html", import.meta.url),
    "utf8",
  );

  assert.match(
    trainer,
    /@media \(max-width: 760px\) \{\s*\.app \{ padding-bottom: 64px; \}\s*\.learning-workspace \{ padding: 12px; \}\s*\.media-panel \{ padding: 6px; \}/,
  );
  assert.ok(
    trainer.indexOf('id="playerControls"') < trainer.indexOf('class="media-panel ui-card"'),
    "the media panel follows the shared toolbar",
  );
  assert.doesNotMatch(trainer, /class="media-heading"/);
});
