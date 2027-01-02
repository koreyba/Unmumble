// Exposed to the standalone Trainer as one synchronous classic script.
export { createPhraseSpeaker } from "../phrase-speech.ts";
export { signInHref } from "../client-session.ts";
export { applyStudyLanguages, clientLanguage, languageKey, languages, phraseSearchKey, studyFetch } from "../learning-language.ts";
export { readMigratedStorage, writeMigratedStorage } from "../browser-storage.ts";
export {
  createGuestLibrary, GUEST_LIBRARY_STORAGE_KEY, LEGACY_GUEST_LIBRARY_STORAGE_KEYS,
} from "../guest-library.ts";
export { observeNavigationLabels } from "../navigation-labels.ts";
export { parseVideoTime } from "../video-time.ts";
export { guestPhraseKey, guestCards, loadGuestLibrary } from "./guest.ts";
export { saveReturnTo, storePendingSave } from "../pending-save.ts";
export { createTranslationLookup, savePhrase } from "./selection.ts";
export { createVideoProgress, cleanFullVideoText } from "./video-progress.ts";
export { createVideoResume } from "./video-resume.ts";
export { createRepeat, nextLanding } from "./repeat.ts";
export { createCaptionWait } from "./caption-wait.ts";
