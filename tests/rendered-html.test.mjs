import english from "../locales/en.json" with { type: "json" };
import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import test from "node:test";
import { readGlobalStyles } from "./helpers/styles.mjs";
import { readVideosSource, readWorkspaceSource } from "./helpers/sources.mjs";

test("build includes development preview metadata", async () => {
  const bundle = await readFile(
    new URL("../dist/server/index.js", import.meta.url),
    "utf8",
  );

  assert.match(bundle, /["']codex-preview["']\s*:\s*["']development["']/i);
});

test("unified site navigation exposes every primary section", async () => {
  const navigation = await readFile(
    new URL("../app/components/site-navigation.tsx", import.meta.url),
    "utf8",
  );
  const home = await readFile(new URL("../app/components/home-landing.tsx", import.meta.url), "utf8");
  const library = await readFile(new URL("../app/library/page.tsx", import.meta.url), "utf8");
  const practice = await readFile(new URL("../app/practice/page.tsx", import.meta.url), "utf8");
  const workspace = await readWorkspaceSource();
  const videos = await readFile(new URL("../app/videos/page.tsx", import.meta.url), "utf8");
  const integrations = await readFile(new URL("../app/integrations/page.tsx", import.meta.url), "utf8");
  const trainer = await readFile(new URL("../public/trainer.html", import.meta.url), "utf8");

  for (const [href, label] of [
    ["/library", "Library"],
    ["/practice", "Practice"],
    ["/chat", "AI Chat"],
    ["/videos", "Videos"],
    ["/settings", "Settings"],
  ]) {
    assert.match(navigation, new RegExp(`href: "${href.replaceAll("/", "\\/")}"`));
    const id = Object.keys(english).find(key => english[key] === label);
    assert.ok(id && navigation.includes(`label: "${id}"`));
    assert.match(trainer, new RegExp(`href="${href}"[^>]*>[\\s\\S]*?site-primary-link-label">${label}<`));
  }

  assert.match(library, /<PhraseWorkspace surface="library"/);
  assert.match(home, /<SiteNavigation active="home"/);
  assert.ok(home.includes('"home.headline"'));
  assert.ok(english["home.headline"].includes("You know the words."));
  assert.ok(home.includes('"home.learnToHear"'));
  assert.match(english["home.learnToHear"], /Learn to hear them\./);
  assert.ok(home.includes('"home.problem"'));
  assert.match(english["home.problem"], /Progress begins when you connect the sounds with the actual words—and repeat until the phrase becomes recognizable without captions\./);
  assert.doesNotMatch(home, /<PhraseWorkspace/);
  assert.match(practice, /<PhraseWorkspace surface="practice"/);
  assert.match(workspace, /<SiteNavigation\s+active=\{surface\}/);
  assert.match(videos, /<SiteNavigation\s+active="videos"/);
  assert.match(integrations, /<SiteNavigation\s+active="settings"/);
  assert.match(trainer, /href="\/practice" aria-current="page">[\s\S]*?site-primary-link-label">Practice</);
});

test("Library catalogs new phrases while Practice owns the learning queues", async () => {
  const appEntries = await readdir(new URL("../app/", import.meta.url));
  assert.ok(appEntries.includes("practice"), "Practice needs its own route instead of opening the trainer");

  const library = await readFile(new URL("../app/library/page.tsx", import.meta.url), "utf8");
  const practice = await readFile(new URL("../app/practice/page.tsx", import.meta.url), "utf8");
  const workspace = await readWorkspaceSource();
  const styles = await readGlobalStyles();
  const worker = await readFile(new URL("../worker/index.ts", import.meta.url), "utf8");
  const trainer = await readFile(new URL("../public/trainer.html", import.meta.url), "utf8");

  assert.match(library, /<PhraseWorkspace surface="library"\s*\/>/);
  assert.match(practice, /<PhraseWorkspace surface="practice"\s*\/>/);
  assert.match(workspace, /const practiceTabs[^=]*=\s*\[[\s\S]*?practice\.toLearn[\s\S]*?practice\.learning[\s\S]*?practice\.learned[\s\S]*?\];/);
  assert.doesNotMatch(workspace.match(/const practiceTabs[^=]*=\s*\[([\s\S]*?)\];/)?.[1] || "", /Pick/);
  assert.match(workspace, /surface === "practice" \? "learning_now" : "pick"/);
  // Filter counts describe the catalog the list shows, so a phrase you already added still counts.
  assert.match(workspace, /phrases\.filter\(\(phrase\) => phrase\.analysis\?\.kind === kind\)\.length/);
  assert.match(workspace, /const formatPhrases = phrases\.filter\(\(p\) => p\.analysis\?\.kind === activeFormat\)/);
  assert.doesNotMatch(workspace, /phrase\.status === "pick" && phrase\.analysis\?\.kind === kind/);
  assert.match(workspace, /surface === "practice" && \([\s\S]*?aria-label=\{t\("practice\.tabs"\)\}/);
  assert.match(workspace, /<PracticeAction highlighted=\{isLearningNow\} onClick=\{\(\) => onOpen\(phrase\)\} \/>/);
  assert.match(workspace, /onOpen=\{openPhrase\}/);
  assert.match(workspace, /window\.location\.assign\(buildTrainerHref\(phrase\.id, phrase\.text, surface === "practice"\)\)/);
  assert.match(workspace, /phrase\.markLearned/);
  assert.match(styles, /\.practice-tabs \{[^}]*grid-template-columns: repeat\(4, minmax\(0, 1fr\)\)/);
  assert.match(styles, /\.phrase-row \{[^}]*display: grid;/);
  assert.match(worker, /PUBLIC_DOCUMENT_PATHS[^;]*"\/practice"/);
  assert.match(worker, /PUBLIC_DOCUMENT_PATHS[^;]*"\/library"/);
  assert.match(worker, /PUBLIC_DOCUMENT_PATHS[^;]*"\/chat"/);
  assert.match(trainer, /if \(!fullVideoMode && !initialViewerParams\.get\("phrase"\)\?\.trim\(\)\) \{[\s\S]*?window\.location\.replace\("\/practice"\);/);
  assert.doesNotMatch(trainer, /viewerParams\.get\("phrase"\)\?\.trim\(\) \|\| BASE_PHRASES\[0\]\.q/);
});

test("trainer exposes word and selected-phrase actions", async () => {
  const trainer = await readFile(
    new URL("../public/trainer.html", import.meta.url),
    "utf8",
  );

  assert.match(trainer, /import \{ observeTextSelection, renderSelectionToolbar \} from "\/selection-toolbar.js"/);
  assert.match(trainer, /observeTextSelection\(el\.captionText,/);
  assert.match(trainer, /mountSelectionToolbar\(renderSelectionToolbar\)/);
  assert.match(trainer, /getText: takeCaptionSelection/);
  assert.match(trainer, /fetch\("\/api\/translate"/);
  assert.match(trainer, /const translationCache = new Map\(\)/);
  assert.match(trainer, /translationAbortController/);
  assert.doesNotMatch(trainer, /state\.translationCache/);
  assert.doesNotMatch(trainer, /Google Cloud Translation API key/);
});

test("YouGlish uses a direct phrase query and Tatoeba tracks stay random", async () => {
  const trainer = await readFile(
    new URL("../public/trainer.html", import.meta.url),
    "utf8",
  );
  const examplesRoute = await readFile(
    new URL("../app/api/examples/route.ts", import.meta.url),
    "utf8",
  );
  const schema = await readFile(
    new URL("../db/schema.ts", import.meta.url),
    "utf8",
  );
  const page = await readWorkspaceSource();
  assert.match(trainer, /id="exampleMode"/);
  assert.match(trainer, /id="saveExampleBtn"/);
  assert.match(trainer, /`"\$\{query\}"`/);
  assert.match(trainer, /`\$\{query\} #\$\{example\.external_id\}`/);
  assert.match(trainer, /event && event\.video/);
  assert.match(trainer, /provider: state\.source/);
  assert.match(trainer, /audioId: Number\(example\.external_id\)/);
  assert.match(trainer, /tatoebaTracks = orderProviderItems/);
  assert.match(trainer, /function orderProviderItems\(items\) \{\s*return shuffled\(items\);\s*\}/);
  assert.match(trainer, /fetchYouglish\(`"\$\{query\}"`, query\);/);
  assert.doesNotMatch(trainer, /data-example-order=/);
  assert.doesNotMatch(examplesRoute, /CREATE TABLE IF NOT EXISTS phrase_examples/);
  assert.match(examplesRoute, /LEFT JOIN phrase_examples/);
  assert.match(examplesRoute, /example: publicExample/);
  assert.match(examplesRoute, /validExampleId\(provider, externalId\)/);
  const { validExampleId } = await import("../lib/vocabulary/examples.ts");
  assert.ok(validExampleId("tatoeba", "12345"));
  assert.equal(validExampleId("tatoeba", "invalid"), false);
  assert.ok(validExampleId("youglish", "example0001"));
  assert.match(examplesRoute, /metadata: parseMetadata/);
  assert.match(schema, /export const phraseExamples/);
  assert.match(schema, /metadata: text\("metadata"\)/);
  assert.match(page, /buildTrainerHref\(phrase\.id, phrase\.text/);
  const inlineScript = trainer.match(/<script>([\s\S]+)<\/script>/)?.[1];
  assert.ok(inlineScript);
  assert.doesNotThrow(() => new Function(inlineScript));
});

test("video history stores account videos independently from phrase examples", async () => {
  const schema = await readFile(
    new URL("../db/schema.ts", import.meta.url),
    "utf8",
  );

  assert.match(schema, /export const savedVideos/);
  assert.match(schema, /youtubeVideoId: text\("youtube_video_id"\)/);
  assert.match(schema, /restoreQuery: text\("restore_query"\)/);
  assert.match(schema, /language: text\("language"\)/);
  assert.match(schema, /accent: text\("accent"\)/);
  assert.match(schema, /uniqueIndex\("idx_saved_videos_user_youtube"\)/);
  assert.match(schema, /index\("idx_saved_videos_user_updated"\)/);
});

test("video history API validates ids and scopes every mutation to the current user", async () => {
  const route = await readFile(
    new URL("../app/api/videos/route.ts", import.meta.url),
    "utf8",
  );
  const migrationNames = await readdir(new URL("../drizzle/", import.meta.url));
  const migrationName = migrationNames.find((name) => name.startsWith("0010_"));
  const migration = migrationName
    ? await readFile(new URL(`../drizzle/${migrationName}`, import.meta.url), "utf8")
    : "";

  assert.match(route, /getCurrentUser\(request\)/);
  assert.match(route, /isYouTubeVideoId\(videoId\)/);
  assert.match(route, /!originQuery \|\| !restoreQuery/);
  assert.match(route, /language === "english"/);
  assert.match(route, /accent === "us" \|\| accent === "uk"/);
  assert.match(route, /ON CONFLICT\(user_id, youtube_video_id\) DO UPDATE/);
  assert.match(route, /WHERE user_id = \?/);
  assert.match(route, /p\.source_type = 'preset' OR p\.owner_id = \?/);
  assert.match(route, /export async function GET/);
  assert.match(route, /export async function POST/);
  assert.match(route, /export async function DELETE/);
  assert.match(route, /request\.text\(\)/);
  assert.match(route, /Request body is too large/);
  assert.match(route, /Invalid JSON body/);
  assert.match(migration, /ALTER TABLE [`]saved_videos[`] ADD [`]language[`]/);
  assert.match(migration, /ALTER TABLE [`]saved_videos[`] ADD [`]accent[`]/);
});

test("legacy owner migration carries saved videos into the authenticated account", async () => {
  const auth = await readFile(
    new URL("../lib/auth.ts", import.meta.url),
    "utf8",
  );

  assert.match(auth, /INSERT OR IGNORE INTO saved_videos/);
  assert.match(auth, /origin_query, restore_query, restore_anchor_seconds,[\s\S]*?origin_caption/);
  assert.match(auth, /current\.youtube_video_id = legacy\.youtube_video_id/);
  assert.match(auth, /DELETE FROM saved_videos WHERE user_id = \?/);
});

test("Continue watching opens viewed videos in the shared YouGlish trainer", async () => {
  const page = await readVideosSource();

  assert.match(page, /<h1>\{t\("nav\.videos"\)\}<\/h1>/);
  assert.match(page, /Continue watching/);
  assert.match(page, /videos\.empty/);
  assert.doesNotMatch(page, /Saved videos|Watch later|No videos saved yet/i);
  assert.match(page, /fetch\("\/api\/videos"/);
  assert.match(page, /<GuestPreview tab="videos"/);
  assert.doesNotMatch(page, /GUEST_LIBRARY_STORAGE_KEY|removeGuestSavedVideo/);
  assert.match(page, /buildFullVideoTrainerUrl/);
  assert.match(page, /readYouTubeResume/);
  assert.match(page, /window\.location\.assign\(fullVideoUrl\)/);
  // The hook can restore a removed video and resumes a pending save through the shared login helper.
  const posts = [...page.matchAll(/method:\s*"POST"/g)];
  assert.equal(posts.length, 1);
  assert.ok(page.indexOf('method: "POST"') > page.indexOf("async function undoRemove()"));
  assert.doesNotMatch(page, /YouTubePlayer/);
  assert.doesNotMatch(page, /youtube\.com\/iframe_api|new window\.YT\.Player/);
});

test("Full Video Mode keeps learning controls and removes result-only controls", async () => {
  const trainer = await readFile(
    new URL("../public/trainer.html", import.meta.url),
    "utf8",
  );

  assert.match(trainer, /full-video-mode/);
  assert.match(trainer, /fullVideoMode/);
  assert.match(trainer, /<script src="\/youglish-video-restore\.js"><\/script>/);
  assert.match(trainer, /fullVideoOrigin\.restoreQuery/);
  assert.match(trainer, /resumeCaption/);
  assert.match(trainer, /MAX_OBSERVED_CAPTIONS = 200/);
  assert.match(trainer, /result\.history\.slice\(-MAX_OBSERVED_CAPTIONS\)/);
  assert.match(trainer, /#\$\{fullVideoOrigin\.videoId\}/);
  assert.match(
    trainer,
    /function createYouglishWidget\(\{ autoStart = fullVideoMode \? 0 : 1 \} = \{\}\)/,
  );
  assert.match(trainer, /window\.addEventListener\("popstate"/);
  assert.match(trainer, /id="repeatCaptionBtn"/);
  assert.match(trainer, /id="selectionActions"/);
  assert.match(trainer, /listen: listenToText/);
  assert.match(trainer, /body\.full-video-mode[^}]*#replayBtn/s);
  assert.match(trainer, /body\.full-video-mode[^}]*\.video-navigation/s);
  assert.match(trainer, /body\.full-video-mode[^}]*#exampleTools/s);
  assert.match(trainer, /el\.accentControl\.hidden = tatoeba \|\| fullVideoMode;/);
  assert.doesNotMatch(trainer, /history\.pushState\(\{ fullVideo: true \}/);

  const listenTransition = trainer.match(/function listenToText\(text\) \{([\s\S]*?)\n    \}/)?.[1] || "";
  assert.match(listenTransition, /persistFullVideoProgress\(\{ flush: true \}\)/);
  assert.match(listenTransition, /history\.pushState\(\{ listenFromFullVideo: true \}/);
  assert.match(trainer, /window\.addEventListener\("popstate"[\s\S]*?fetchPhrase\(fullVideoOrigin\.originalQuery/);
  assert.doesNotMatch(trainer, /const restoreQuery = fullVideoOrigin\.resumeCaption/);
  assert.match(trainer, /event\.state && event\.state\.listenFromFullVideo[\s\S]*?fetchPhrase\(VIEWER_PHRASE, true\)/);
});

test("YouGlish results keep clip filters aligned and save videos without navigation", async () => {
  const trainer = await readFile(
    new URL("../public/trainer.html", import.meta.url),
    "utf8",
  );
  const page = await readWorkspaceSource();
  const navigation = await readFile(
    new URL("../app/components/site-navigation.tsx", import.meta.url),
    "utf8",
  );

  const controls = trainer.indexOf('id="playerControls"');
  const exampleTools = trainer.indexOf('id="exampleTools"');
  const saveClip = trainer.indexOf('id="saveExampleBtn"');
  const watchFullVideo = trainer.indexOf('id="watchFullVideoBtn"');
  assert.ok(
    exampleTools < saveClip && saveClip < watchFullVideo && watchFullVideo < controls,
    "Save to Videos must sit beside Save clip before the shared toolbar",
  );
  assert.doesNotMatch(trainer, /expandMediaBtn|media-expanded|Expand player|Collapse player/);
  assert.doesNotMatch(trainer, /class="media-heading"/);
  assert.doesNotMatch(trainer, /watchLaterBtn|Watch later/i);
  assert.match(trainer, /Save clip/);
  assert.match(trainer, /fetch\("\/api\/videos"/);
  assert.match(trainer, /savedVideos/);
  assert.match(trainer, /el\.watchFullVideoBtn\.addEventListener\("click", saveCurrentVideo\)/);
  assert.match(trainer, /currentYouglishVideoId/);
  assert.match(trainer, /\^\[A-Za-z0-9_-\]\{11\}\$/);
  assert.match(trainer, /const itemLabel = state\.source === "tatoeba" \? "example" : "clip"/);
  assert.match(trainer, /function recordCurrentVideoHistory\(origin, progress\)/);
  assert.match(trainer, /requestAccountSave\("\/videos", \{ \.\.\.origin, progress \}\)/);
  assert.equal(
    [...trainer.matchAll(/recordCurrentVideoHistory\(/g)].length,
    2,
    "initial history must use a single save path",
  );
  assert.match(page, /<SiteNavigation\s+active=\{surface\}/);
  assert.match(navigation, /href: "\/videos"/);
});

test("DeepL credentials stay in the shared server helper", async () => {
  const helper = await readFile(
    new URL("../lib/deepl.ts", import.meta.url),
    "utf8",
  );

  assert.match(helper, /getAuthenticatedUser/);
  assert.match(helper, /Authorization: `DeepL-Auth-Key \$\{apiKey\}`/);
  assert.match(helper, /target_lang: targetLanguage/);
  assert.match(helper, /AbortController/);
  assert.match(helper, /DEEPL_TIMEOUT_MS/);
  assert.match(helper, /readIntegrationSecret\(userId, "deepl"\)/);
  assert.doesNotMatch(helper, /hasIntegrationSession/);
  assert.match(helper, /request\?: Request/);
});

test("learning phrases persist and render their translation", async () => {
  const route = await readFile(
    new URL("../app/api/phrases/route.ts", import.meta.url),
    "utf8",
  );
  const repository = await readFile(
    new URL("../lib/vocabulary/repository.ts", import.meta.url),
    "utf8",
  );
  const page = await readWorkspaceSource();
  assert.match(route, /savePracticeCards\(db, user.subject/);
  assert.match(repository, /createVocabularyMutationPlanner/);
  assert.match(repository, /await db\.batch\(plan\.statements\)/);
  assert.match(route, /translateEnglishToNativeLanguage/);
  assert.match(route, /optionalTranslationForPhrase/);
  assert.match(route, /translationPending/);
  assert.match(route, /COALESCE\(progress\.status, 'pick'\) != 'pick'/);
  assert.match(route, /p\.translation = ''/);
  assert.match(route, /phrase_progress/);
  assert.match(page, /phrase\.translation \? `\$\{t\("practice\.yours"\)\} · \$\{phrase\.translation\}`/);
});

test("MVP UX persists phrase context and exposes global library sorting", async () => {
  const route = await readFile(
    new URL("../app/api/phrases/route.ts", import.meta.url),
    "utf8",
  );
  const schema = await readFile(
    new URL("../db/schema.ts", import.meta.url),
    "utf8",
  );
  const page = await readWorkspaceSource();
  const migration = await readFile(
    new URL("../drizzle/0005_special_ogun.sql", import.meta.url),
    "utf8",
  );

  assert.doesNotMatch(route, /CREATE TABLE IF NOT EXISTS|ALTER TABLE.*context/);
  assert.match(route, /payload\.context/);
  assert.match(route, /payload\.translation/);
  const meanings = await readFile(new URL("../lib/vocabulary/edit-practice-phrase.ts", import.meta.url), "utf8");
  assert.match(route, /\$\{practiceTranslation\} AS translation/);
  assert.match(route, /\$\{practiceContext\} AS context/);
  assert.match(route, /\$\{personalMeaningJoin\}/);
  assert.match(meanings, /candidate\.user_id = \? AND candidate\.phrase_id = p\.id/);
  assert.match(meanings, /p\.source_type = 'preset' OR p\.translation = ''/);
  assert.match(schema, /context: text\("context"\)/);
  assert.match(migration, /ALTER TABLE [`]phrases[`] ADD [`]context[`]/);
  assert.match(page, /phrase-sort/);
  assert.match(page, /added_desc/);
  assert.match(page, /localStorage/);
  assert.match(page, /created_at/);
});

test("MVP UX keeps saved filters global and separates caption/video navigation", async () => {
  const trainer = await readFile(
    new URL("../public/trainer.html", import.meta.url),
    "utf8",
  );

  assert.match(trainer, /id="prevCaptionBtn"/);
  assert.match(trainer, /id="nextCaptionBtn"/);
  assert.match(trainer, /<script src="\/caption-navigation\.js"><\/script>/);
  assert.match(trainer, /id="prevVideoBtn"/);
  assert.match(trainer, /id="nextVideoBtn"/);
  assert.doesNotMatch(trainer, /id="exampleOrder"/);
  assert.doesNotMatch(trainer, /data-example-order=/);
  assert.doesNotMatch(trainer, /function setExampleOrder/);
  assert.match(trainer, /captionHistory/);
  assert.match(trainer, /current_time/);
  assert.match(trainer, /onCaptionConsumed/);
  assert.match(trainer, /repeatCaptionBtn/);
  assert.doesNotMatch(trainer, /captionNavigationMethod/);
  assert.doesNotMatch(trainer, /move\(-5\)/);
  assert.match(trainer, /class="learning-workspace ui-card"/);
  assert.match(trainer, /class="media-panel ui-card"/);
  assert.match(trainer, /id="translationAddBtn"/);
});

test("library and integration surfaces use English UI labels", async () => {
  const surfaces = await Promise.all([
    readFile(new URL("../app/components/phrase-workspace.tsx", import.meta.url), "utf8"),
    readFile(new URL("../app/integrations/page.tsx", import.meta.url), "utf8"),
    readFile(new URL("../app/layout.tsx", import.meta.url), "utf8"),
  ]);

  for (const surface of surfaces) assert.doesNotMatch(surface, /[\u0400-\u04FF]/);
  assert.ok(surfaces[0].includes('"library.tagline"'));
  assert.ok(english["library.tagline"].includes("Train connected speech."));
  assert.ok(surfaces[1].includes('"settings.translationHint"'));
  assert.match(english["settings.translationHint"], /Translate English phrases into your native language\./);
  assert.match(surfaces[2], /<html lang=\{lang\} suppressHydrationWarning>/);
});

test("phrase controls use timing-aware caption events and expose repeat state", async () => {
  const trainer = await readFile(
    new URL("../public/trainer.html", import.meta.url),
    "utf8",
  );

  assert.match(trainer, /id="repeatCaptionBtn"/);
  assert.match(trainer, /aria-pressed/);
  // Repeat is a toggle: aria-pressed drives the shared pressed look, hover keeps it.
  assert.match(trainer, /id="repeatCaptionBtn" class="ui-button"[^>]*aria-pressed="false"/);
  assert.match(trainer, /el\.repeatCaptionBtn\.setAttribute\("aria-pressed", String\(repeatCaptionEnabled\)\)/);
  assert.match(
    await readFile(new URL("../public/ui.css", import.meta.url), "utf8"),
    /\.ui-button\[aria-pressed="true"\]:not\(:disabled\) \{[\s\S]*?--ui-bg-hover: var\(--color-interactive-soft-hover\);[\s\S]*?--ui-shadow-hover: inset 0 0 0 1px var\(--color-interactive\);/,
  );
  assert.match(trainer, /onCaptionConsumed/);
  assert.match(trainer, /onPlayerStateChange/);
  assert.match(trainer, /event\.current_time/);
  assert.match(trainer, /lastKnownTime/);
  assert.match(trainer, /captionNavigationBusy/);
  assert.match(trainer, /captionNavigation\.neighbors/);
  assert.doesNotMatch(trainer, /seekByCaptionSteps/);
  assert.doesNotMatch(trainer, /captionNavigationMethod/);
  assert.doesNotMatch(trainer, /move\(-5\)/);
});

test("Tatoeba hides timed caption controls but keeps whole-track navigation", async () => {
  const trainer = await readFile(
    new URL("../public/trainer.html", import.meta.url),
    "utf8",
  );

  assert.match(trainer, /id="captionNavigation"[^>]*hidden/);
  assert.match(trainer, /id="repeatCaptionBtn"[^>]*hidden/);
  assert.match(trainer, /const captionsAvailable = state\.source === "youglish"/);
  assert.match(trainer, /el\.captionNavigation\.hidden = !captionsAvailable/);
  assert.match(trainer, /el\.repeatCaptionBtn\.hidden = !captionsAvailable/);
  assert.match(trainer, /id="prevVideoBtn"/);
  assert.match(trainer, /id="nextVideoBtn"/);
});

test("integrations keep provider keys server-side and expose only status", async () => {
  const page = await readFile(
    new URL("../app/integrations/page.tsx", import.meta.url),
    "utf8",
  );
  const route = await readFile(
    new URL("../app/api/integrations/route.ts", import.meta.url),
    "utf8",
  );
  const crypto = await readFile(
    new URL("../lib/integration-secrets.ts", import.meta.url),
    "utf8",
  );
  const schema = await readFile(
    new URL("../db/schema.ts", import.meta.url),
    "utf8",
  );

  assert.match(page, /type="password"/);
  assert.match(page, /fetch\("\/api\/integrations"/);
  assert.match(route, /configured/);
  assert.doesNotMatch(route, /return Response\.json\([^\n]*key/);
  assert.match(crypto, /INTEGRATIONS_ENCRYPTION_KEY/);
  assert.match(crypto, /AES-GCM/);
  assert.match(crypto, /crypto\.subtle\.encrypt/);
  assert.match(crypto, /crypto\.subtle\.decrypt/);
  assert.match(schema, /export const integrationSecrets/);
  assert.match(crypto, /user_id/);
  assert.match(crypto, /encryption_version/);
  assert.match(crypto, /v2:/);
  assert.doesNotMatch(crypto, /createIntegrationSession/);
  assert.match(route, /getCurrentUser/);
  assert.match(route, /unauthorizedResponse/);
  assert.match(schema, /export const users/);
  assert.match(schema, /export const phraseProgress/);
  assert.match(schema, /userId: text\("user_id"\)/);
});

test("Worker exchanges Access login identity for a D1 application session and strips client identity", async () => {
  const worker = await readFile(
    new URL("../worker/index.ts", import.meta.url),
    "utf8",
  );
  const context = await readFile(
    new URL("../lib/user-context.ts", import.meta.url),
    "utf8",
  );
  const access = await readFile(
    new URL("../lib/access-session.ts", import.meta.url),
    "utf8",
  );
  const appSession = await readFile(
    new URL("../lib/app-session.ts", import.meta.url),
    "utf8",
  );
  const sessionStore = await readFile(
    new URL("../lib/d1-app-sessions.ts", import.meta.url),
    "utf8",
  );

  assert.match(access, /jwtVerify/);
  assert.match(access, /Cf-Access-Jwt-Assertion/);
  assert.doesNotMatch(access, /CF_Authorization/);
  assert.match(worker, /verifyAccessJwtIdentity/);
  assert.match(worker, /issueAppSession/);
  assert.match(worker, /resolveAppSession/);
  assert.match(worker, /revokeAppSession/);
  assert.match(worker, /ACCESS_TEAM_DOMAIN/);
  assert.match(worker, /ACCESS_AUD/);
  assert.match(worker, /headers\.delete\(AUTHENTICATED_USER_HEADER\)/);
  assert.match(worker, /encodeUserContext/);
  assert.match(worker, /return unauthorizedResponse\(\)/);
  assert.match(context, /decodeUserContext/);
  assert.match(context, /AUTHENTICATED_USER_HEADER/);
  assert.match(appSession, /crypto\.getRandomValues/);
  assert.match(appSession, /crypto\.subtle\.digest\("SHA-256"/);
  assert.match(sessionStore, /JOIN users/);
});
