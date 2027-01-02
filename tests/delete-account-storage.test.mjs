import test from "node:test";
import assert from "node:assert/strict";
import { clearAccountStorage } from "../lib/clear-account-storage.ts";

test("account deletion only clears the current account and its matching legacy mirrors", () => {
  const values = new Map([
    ["unmumble-trainer-v1:student%3Aa", "a"],
    ["unmumble-trainer-v1:student%3Aa:de", "a-de"],
    ["unmumble-youtube-progress-v1:student%3Aa:de", "a-de"],
    ["connected-speech-trainer-v1:student%3Aa", "old-a"],
    ["connected-speech-trainer-v1", "old-a"],
    ["unmumble-youtube-progress-v1:student%3Aa", "a"],
    ["listen-to-learn-youtube-progress-v1:student%3Aa", "old-a"],
    ["listen-to-learn-youtube-progress-v1", "b"],
    ["unmumble-trainer-v1:anonymous", "guest"],
    ["unmumble-youtube-progress-v1:student%3Ab", "b"],
    ["unmumble.pendingLogin", "pending"],
    ["unmumble.chatConsent.v1:student%3Aa", "yes"],
    ["unmumble.chatConsent.v2:student%3Aa", "yes"],
    ["unmumble.mediaConsent.v1:student%3Aa", "yes"],
    ["unmumble.progressView.v1:student%3Aa", "2026-12-30|5|1"],
    ["unmumble.progressView.v1:student%3Ab", "2026-12-30|5|1"],
    ["theme", "dark"],
  ]);
  const storage = {
    getItem: key => values.get(key) ?? null,
    removeItem: key => values.delete(key),
  };
  clearAccountStorage(storage, "student:a");
  clearAccountStorage(storage, "student:a");
  clearAccountStorage(storage, "");
  clearAccountStorage(storage, "anonymous");
  assert.deepEqual([...values], [
    ["listen-to-learn-youtube-progress-v1", "b"],
    ["unmumble-trainer-v1:anonymous", "guest"],
    ["unmumble-youtube-progress-v1:student%3Ab", "b"],
    ["unmumble.progressView.v1:student%3Ab", "2026-12-30|5|1"],
    ["theme", "dark"],
  ]);
});
