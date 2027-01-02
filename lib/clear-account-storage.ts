import { languageCodes, languageKey } from "./learning-language.ts";
import { legacyYoutubeProgressStorageKeys, youtubeProgressStorageKey } from "./client-session.ts";
import { progressViewKey } from "./progress/feedback.ts";

type AccountStorage = Pick<Storage, "getItem" | "removeItem">;

// Older builds also mirrored progress to a key shared by every browser profile.
// Only remove a shared copy when it matches one of this account's snapshots.
export function clearAccountStorage(storage: AccountStorage, userId: string) {
  if (!userId || userId === "anonymous") return;
  const suffix = encodeURIComponent(userId);
  const [legacyVideo, sharedVideo] = legacyYoutubeProgressStorageKeys(userId, "en");
  const groups = [
    ["connected-speech-trainer-v1", "unmumble-trainer-v1:" + suffix, "connected-speech-trainer-v1:" + suffix],
    [sharedVideo, youtubeProgressStorageKey(userId, "en"), legacyVideo],
  ];
  for (const [shared, ...scoped] of groups) {
    const snapshot = storage.getItem(shared);
    if (snapshot !== null && scoped.some(key => storage.getItem(key) === snapshot)) {
      storage.removeItem(shared);
    }
    for (const key of scoped) storage.removeItem(key);
  }
  for (const language of languageCodes) {
    if (language === "en") continue;
    storage.removeItem(languageKey("unmumble-trainer-v1:" + suffix, language));
    storage.removeItem(youtubeProgressStorageKey(userId, language));
  }
  storage.removeItem("unmumble.pendingLogin");
  storage.removeItem("unmumble.chatConsent.v1:" + suffix);
  storage.removeItem("unmumble.chatConsent.v2:" + suffix);
  storage.removeItem("unmumble.mediaConsent.v1:" + suffix);
  for (const language of languageCodes) storage.removeItem(progressViewKey(userId, language));
}
