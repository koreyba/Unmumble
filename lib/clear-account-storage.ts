import { legacyYoutubeProgressStorageKeys, youtubeProgressStorageKey } from "./client-session.ts";
import { progressViewKey } from "./progress/feedback.ts";
import { visitStorageKey } from "../public/progress-visits.js";

type AccountStorage = Pick<Storage, "getItem" | "removeItem">;

// Older builds also mirrored progress to a key shared by every browser profile.
// Only remove a shared copy when it matches one of this account's snapshots.
export function clearAccountStorage(storage: AccountStorage, userId: string) {
  if (!userId || userId === "anonymous") return;
  const suffix = encodeURIComponent(userId);
  const [legacyVideo, sharedVideo] = legacyYoutubeProgressStorageKeys(userId);
  const groups = [
    ["connected-speech-trainer-v1", "unmumble-trainer-v1:" + suffix, "connected-speech-trainer-v1:" + suffix],
    [sharedVideo, youtubeProgressStorageKey(userId), legacyVideo],
  ];
  for (const [shared, ...scoped] of groups) {
    const snapshot = storage.getItem(shared);
    if (snapshot !== null && scoped.some(key => storage.getItem(key) === snapshot)) {
      storage.removeItem(shared);
    }
    for (const key of scoped) storage.removeItem(key);
  }
  storage.removeItem("unmumble.pendingLogin");
  storage.removeItem("unmumble.chatConsent.v1:" + suffix);
  storage.removeItem("unmumble.mediaConsent.v1:" + suffix);
  storage.removeItem(visitStorageKey(userId));
  storage.removeItem(progressViewKey(userId));
}
