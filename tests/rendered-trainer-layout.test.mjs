import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { JSDOM } from "jsdom";

test("the initial trainer document has one column with captions and controls above the media", async () => {
  const html = await readFile(new URL("../public/trainer.html", import.meta.url), "utf8");
  const layout = await readFile(new URL("../public/practice-focus.css", import.meta.url), "utf8");
  const doc = JSDOM.fragment(html);
  assert.equal(doc.querySelectorAll(".trainer-stage").length, 1);
  assert.ok(doc.querySelector(".trainer-stage > .learning-workspace + .media-panel > #mediaFrameSlot"));
  assert.ok(doc.querySelector(".learning-workspace > .caption-box:has(#captionNavigation + #captionText) ~ #playerControls"));
  assert.ok(doc.querySelector("#playerControls + #exampleMessage"));
  assert.match(layout, /\.trainer-stage \{[^}]*grid-template-columns: minmax\(0, 1fr\);/);
  assert.doesNotMatch(html, /sticky-stage|position: sticky;|body \{[^}]*overflow-x: hidden/);
});

test("both dialogs are present and closed before the trainer attaches handlers", async () => {
  const html = await readFile(new URL("../public/trainer.html", import.meta.url), "utf8");
  const doc = JSDOM.fragment(html);
  for (const id of ["practiceSettings", "phraseDetail"]) {
    const trigger = doc.querySelector(".viewer-header #" + id + "Button");
    assert.equal(trigger.getAttribute("aria-haspopup"), "dialog");
    assert.equal(trigger.getAttribute("aria-controls"), id);
    const dialog = doc.querySelector("dialog#" + id);
    assert.equal(dialog.open, false);
    assert.equal(dialog.querySelector("h2").id, dialog.getAttribute("aria-labelledby"));
    assert.ok(dialog.querySelector('button[aria-label="Close"]'));
  }
  assert.ok(doc.querySelector("#phraseDetailButton[hidden]"));
  assert.ok(doc.querySelector("#practiceSettings > .source-row > #sourceSwitch"));
  assert.equal(doc.querySelectorAll("#sourceSwitch").length, 1);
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
  assert.match(trainer, /<p data-i18n>Tap a word to translate it\. Select a phrase to listen or add it to your vocabulary\.<\/p>/);
  // Every caption change would be announced; only status/message regions are live.
  assert.match(trainer, /<div class="caption-box">/);
  assert.doesNotMatch(trainer, /class="caption-box"[^>]*aria-live/);
  assert.match(trainer, /<output id="translationResult" class="translation-result"/);
  assert.match(trainer, /<output id="lineTranslation"/);
  assert.match(trainer, /<output id="translationFeedback"/);
  assert.match(trainer, /id="exampleMessage" class="example-message" role="status"/);
  assert.match(trainer, /id="selectionMessage" class="selection-message" role="status"/);
});

test("Save clip works outside the library and Back respects course catalog availability", async () => {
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
  assert.match(backAction, /if \(history\.length > 1\) history\.back\(\);\s*else window\.location\.href = course\.catalog \? "\/library" : "\/practice";/);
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
