import { applyStudyLanguages, clientLanguage, languageKey } from "./learning-language.ts";
import { audioSession } from "./chat-audio/cache.ts";

export type AccountSessionUser = {
  id: string;
  email: string;
  subscriptionsVisible?: boolean;
  chatLocked?: boolean;
  videosLocked?: boolean;
  name: string;
};

type SessionFetcher = (
  input: RequestInfo | URL,
  init?: RequestInit,
) => Promise<Response>;

export const SIGN_OUT_HREF = "/logout";
export const APP_LOGOUT_HREF = "/api/logout";
const YOUTUBE_PROGRESS_STORAGE_PREFIX = "unmumble-youtube-progress-v1:";
const LEGACY_YOUTUBE_PROGRESS_STORAGE_PREFIX = "listen-to-learn-youtube-progress-v1:";
const LEGACY_YOUTUBE_PROGRESS_STORAGE_KEY = "listen-to-learn-youtube-progress-v1";

type SignOutNavigator = (target: string) => void;

export async function completeSignOut(
  fetcher: SessionFetcher = fetch,
  navigate: SignOutNavigator = (target) => window.location.replace(target),
) {
  try {
    const response = await fetcher(APP_LOGOUT_HREF, {
      method: "POST",
      cache: "no-store",
      credentials: "same-origin",
    });
    if (!response.ok) return false;
  } catch {
    return false;
  }

  await audioSession(null);
  navigate("/");
  return true;
}

export function signInHref(returnTo: string, study = clientLanguage()) {
  const path = `/sign-in?returnTo=${encodeURIComponent(returnTo)}`;
  return study === "en" ? path : path + "&study=" + study;
}

export function youtubeProgressStorageKey(userId: string | null | undefined, language = clientLanguage()) {
  return languageKey(YOUTUBE_PROGRESS_STORAGE_PREFIX + (userId ? encodeURIComponent(userId) : "anonymous"), language);
}

export function legacyYoutubeProgressStorageKeys(userId: string | null | undefined, language = clientLanguage()) {
  if (language !== "en") return [];
  const identity = userId ? encodeURIComponent(userId) : "anonymous";
  return [
    LEGACY_YOUTUBE_PROGRESS_STORAGE_PREFIX + identity,
    LEGACY_YOUTUBE_PROGRESS_STORAGE_KEY,
  ];
}

let inFlightSessionPromise: Promise<AccountSessionUser | null> | null = null;

export function accountSession(fetcher: SessionFetcher = fetch) {
  return readAccountSession(fetcher).catch(() => null);
}

// Personal pages can distinguish a signed-out visitor from a temporary outage.
export async function readAccountSession(fetcher: SessionFetcher = fetch) {
  if (fetcher === fetch && inFlightSessionPromise) {
    return inFlightSessionPromise;
  }

  const promise = (async () => {
    try {
      const response = await fetcher("/api/session", {
        cache: "no-store",
        credentials: "same-origin",
      });
      if (!response.ok) throw new Error("Session unavailable");
      const data = await response.json() as { user?: Partial<AccountSessionUser> | null; studyLanguages?: unknown };
      // Stop signed-in actions (including consuming a pending save) until a
      // deliberate switch or retry opens a new document.
      if (fetcher === fetch && !applyStudyLanguages(data.studyLanguages)) throw new Error("Course unavailable");
      if (fetcher === fetch) void audioSession(typeof data.user?.id === "string" && data.user.id || null);
      if (!data.user || typeof data.user.id !== "string" || !data.user.id) {
        return null;
      }
      return {
        id: data.user.id,
        ...(data.user.subscriptionsVisible === true ? { subscriptionsVisible: true } : {}),
        ...(data.user.videosLocked === true ? { videosLocked: true } : {}),
        ...(data.user.chatLocked === true ? { chatLocked: true } : {}),
        email: typeof data.user.email === "string" ? data.user.email : "",
        name: typeof data.user.name === "string" ? data.user.name : "",
      };
    } finally {
      if (fetcher === fetch) {
        inFlightSessionPromise = null;
      }
    }
  })();

  if (fetcher === fetch) {
    inFlightSessionPromise = promise;
  }

  return promise;
}
