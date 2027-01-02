import { clientLanguage, languages, studyFetch } from "../learning-language.ts";
import { readMigratedStorage, writeMigratedStorage } from "../browser-storage.ts";
import { legacyYoutubeProgressStorageKeys, youtubeProgressStorageKey } from "../client-session.ts";
import { MAX_PROGRESS_VIDEOS, type YouTubeProgressEntry } from "../youtube-progress.ts";

type Position = { seconds: number; captionId: string; captionText: string };
type Video = {
  videoId: string; originPhraseId: string; originalQuery: string;
  restoreQuery: string; restoreAnchorTime: number | null;
  originCaption: string; language: string; accent: string;
};
type Snapshot = { origin: Omit<Video, "originalQuery"> & { originQuery: string }; progress: YouTubeProgressEntry };
type Flush = { keepalive: boolean };
type ProgressSync = {
  create(options: {
    intervalMs: number;
    send: (snapshot: Snapshot, options: Flush) => Promise<void>;
    onError: (reason: unknown) => void;
  }): { update(snapshot: Snapshot): void; flush(options: Flush): Promise<void> };
};

async function send(snapshot: Snapshot, { keepalive }: Flush) {
  const response = await studyFetch("/api/videos", {
    method: "POST",
    headers: { "Content-Type": "application/json; charset=utf-8" },
    body: JSON.stringify({ ...snapshot.origin, progress: snapshot.progress }),
    keepalive,
  });
  const data = await response.json().catch(() => null) as { error?: string } | null;
  if (!response.ok) throw new Error(data?.error || `HTTP ${response.status}`);
}

export function cleanFullVideoText(value: unknown, limit: number) {
  return String(value || "").trim().replace(/\s+/g, " ").slice(0, limit);
}

/** Keep the local mirror even in shells without account sync. Never switch its account in place. */
export function createVideoProgress(account: string, sync?: ProgressSync, onError = console.error) {
  const key = youtubeProgressStorageKey(account);
  const oldKeys = legacyYoutubeProgressStorageKeys(account);
  const queue = sync?.create({ intervalMs: 15_000, send, onError });

  function mirror(videoId: string, { seconds, captionId, captionText }: Position) {
    if (!/^[A-Za-z0-9_-]{11}$/.test(videoId) || !Number.isFinite(seconds)) return null;
    try {
      const parsed = JSON.parse(readMigratedStorage(localStorage, key, oldKeys) || "null");
      const videos: Record<string, YouTubeProgressEntry> = parsed?.videos && typeof parsed.videos === "object"
        ? parsed.videos : {};
      const progress = {
        seconds: Math.max(0, seconds),
        captionId: cleanFullVideoText(captionId, 160),
        captionText: cleanFullVideoText(captionText, 1_000),
        updatedAt: new Date().toISOString(),
      };
      videos[videoId] = progress;
      const newest = Object.entries(videos)
        .sort(([, a], [, b]) => Date.parse(b.updatedAt || "0") - Date.parse(a.updatedAt || "0"))
        .slice(0, MAX_PROGRESS_VIDEOS);
      writeMigratedStorage(localStorage, key, oldKeys, JSON.stringify({ version: 1, videos: Object.fromEntries(newest) }));
      return progress;
    } catch {
      return null;
    }
  }

  function persist(video: Video, position: Position, options: { flush?: boolean; keepalive?: boolean } = {}) {
    const progress = mirror(video.videoId, position);
    if (progress && queue) {
      queue.update({
        origin: {
          videoId: video.videoId, originPhraseId: video.originPhraseId, originQuery: video.originalQuery,
          restoreQuery: video.restoreQuery, restoreAnchorTime: video.restoreAnchorTime,
          originCaption: video.originCaption, language: video.language || languages[clientLanguage()].youglish, accent: video.accent || "",
        },
        progress,
      });
      if (options.flush) void queue.flush({ keepalive: Boolean(options.keepalive) });
    }
    return progress;
  }

  return { mirror, persist };
}
