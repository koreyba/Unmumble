import { courseRecoveryTarget } from "./course-navigation.ts";
import { showStudyUnavailable } from "./study-unavailable.ts";
import { parseVideoTime } from "./video-time.ts";
import { isYouTubeVideoId } from "./youtube-player.ts";

// The keys are stable storage / API identifiers. UI and explanation languages
// are independent. Adding a course does not require provisioning users.
export const languages = {
  en: {
    name: "English", youglish: "english", tatoeba: "eng",
    catalog: true, connectedSpeech: true, tours: true, accents: true, chatAudio: true,
    pronunciation: { locale: "en-US", preferredVoices: ["Google US English", "Samantha", "Ava", "Alex", "Allison"] },
    uppercase: /[A-Z]/gu,
    word: /^[a-z]+(?:['-][a-z]+)*$/,
    newChatTitle: "New vocabulary practice",
  },
  de: {
    name: "Deutsch", youglish: "german", tatoeba: "deu",
    catalog: true, connectedSpeech: false, tours: false, accents: false, chatAudio: false,
    pronunciation: { locale: "de-DE", preferredVoices: ["Google Deutsch", "Anna", "Petra"] },
    uppercase: /[A-ZÄÖÜẞ]/gu,
    word: /^[a-zäöüß]+(?:['-][a-zäöüß]+)*$/u,
    newChatTitle: "Neue Wortschatzübung",
  },
} as const;

export type LearningLanguage = keyof typeof languages;
export const languageCodes = Object.keys(languages) as LearningLanguage[];
export function isLearningLanguage(value: unknown): value is LearningLanguage {
  return typeof value === "string" && Object.hasOwn(languages, value);
}

// Accept exactly one registered code. APIs reject invalid input, while
// sign-in treats it as an absent hint for native language detection.
export function studyFromQuery(params: URLSearchParams) {
  const codes = params.getAll("study");
  return codes.length === 1 && isLearningLanguage(codes[0]) ? codes[0] : undefined;
}

const preference = "unmumble.study";
export function storedLanguage(): LearningLanguage {
  try {
    const code = window.localStorage.getItem(preference);
    if (isLearningLanguage(code)) return code;
  } catch { /* Storage may be unavailable in private browsing. */ }
  return "en";
}

// A deep link pins its course in this tab, including subsequent navigation.
// Only the explicit switch changes the device default for newly opened tabs.
export function pinTab(code: LearningLanguage) {
  try { window.sessionStorage.setItem(preference, code); } catch { /* Optional tab storage. */ }
}

// Old full-video bookmarks stored the provider language before study existed.
// A bare video ID on the list does not contain enough information to resume.
function videoLinkLanguage(path: string, trainer: boolean, query: URLSearchParams) {
  const fullVideo = trainer && query.get("fullVideo") === "1";
  const restore = /^\/videos\/?$/.test(path) && parseVideoTime(query.get("restoreAnchorTime")) !== null;
  if (!(fullVideo || restore) || !isYouTubeVideoId(query.get("video"))
    || !query.get("query")?.trim() || !query.get("restoreQuery")?.trim()) return;
  const provider = query.get("language") || languages.en.youglish;
  return languageCodes.find(code => languages[code].youglish === provider);
}

function readLanguage(): LearningLanguage {
  if (typeof window === "undefined") return "en";
  const location = window.location;
  const query = new URLSearchParams(location?.search);
  const trainer = /^\/trainer(?:\.html|\/)?$/.test(location?.pathname);
  const chat = location?.pathname === "/chat" && query.has("chat");
  const reminder = location?.pathname === "/practice" && query.get("tab") === "review" && query.get("from") === "reminder";
  // Legacy chat links and reminders from older Android shells always refer to English.
  const legacy = chat || reminder ? "en" : videoLinkLanguage(location?.pathname, trainer, query);
  const linked = trainer || legacy ? query.get("study") ?? legacy : null;
  if (isLearningLanguage(linked)) {
    pinTab(linked);
    return linked;
  }
  try {
    const current = window.sessionStorage.getItem(preference);
    if (isLearningLanguage(current)) return current;
  } catch { /* Use device default. */ }
  const code = storedLanguage();
  pinTab(code);
  return code;
}

const selected = readLanguage();
export function clientLanguage(): LearningLanguage {
  return selected;
}

// Only the existing session lookup can opt this document into extra courses.
// Old Workers omit the field. Never cache access across accounts or page loads.
const englishOnly: readonly LearningLanguage[] = ["en"];
let available = englishOnly;
const listeners = new Set<() => void>();
export const availableLanguages = () => available;
export function subscribeLanguages(update: () => void) {
  listeners.add(update);
  return () => { listeners.delete(update); };
}

export function applyStudyLanguages(codes: unknown) {
  available = Array.isArray(codes)
    ? languageCodes.filter(code => code === "en" || codes.includes(code))
    : englishOnly;
  listeners.forEach(update => update());
  if (available.includes(selected)) return true;

  // Keep the current document pinned until an explicit switch or retry.
  showStudyUnavailable(() => selectLanguage("en", courseRecoveryTarget(window.location)));
  return false;
}

// Human-facing search also folds IPA and letters outside the indexed vocabulary alphabet.
export function phraseSearchKey(text: string) {
  return text.normalize("NFC").trim().replace(/\s+/gu, " ").toLocaleLowerCase(clientLanguage());
}

declare global {
  interface Window {
    unmumbleStudy?: { select: (code: LearningLanguage) => Promise<void> };
  }
}

export async function selectLanguage(code: LearningLanguage, target: string) {
  const prior = storedLanguage();
  window.localStorage.setItem(preference, code);
  try {
    await window.unmumbleStudy?.select(code);
  } catch (error) {
    window.localStorage.setItem(preference, prior);
    throw error;
  }
  pinTab(code);
  // A fragment-only navigation can leave the old course mounted. Always
  // start a fresh document, without adding a switch to the back stack.
  window.history.replaceState(null, "", target);
  window.location.reload();
}

export function languageKey(key: string, language = clientLanguage()) {
  return language === "en" ? key : key + ":" + language;
}

// Native bridges carry paths, not arbitrary headers. Scope only first-party
// learning calls. Older clients without a selector continue to use English.
export const studyFetch: typeof fetch = (input, init) => {
  const language = clientLanguage();
  if (language === "en") return fetch(input, init);
  const url = new URL(input instanceof Request ? input.url : input, window.location.href);
  if (url.protocol !== window.location.protocol || url.host !== window.location.host || !url.pathname.startsWith("/api/")) {
    return fetch(input, init);
  }
  url.searchParams.set("study", language);
  return fetch(input instanceof Request ? new Request(url, input) : url.pathname + url.search, init).then(async response => {
    // Rollout can be paused while a tab is open. Other 503s are transient.
    if (response.status === 503) {
      const error = await response.clone().json().catch(() => null) as { code?: string } | null;
      if (error?.code === "STUDY_UNAVAILABLE") applyStudyLanguages(undefined);
    }
    return response;
  });
};
