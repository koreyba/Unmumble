const retryMs = 30_000;
const coveredSeconds = 86_400;
type Cursor = { position: number; isolateFailure: boolean };
type UserProgress = { cursor: Cursor; until: Map<string, number> };
export type BackfillHistory = ReturnType<typeof history>;

export async function backfillKey(payload: string) {
  const hash = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(payload));
  return [...new Uint8Array(hash)].map(byte => byte.toString(16).padStart(2, "0")).join("");
}

function limit<T>(map: Map<string, T>, maximum: number) {
  if (map.size > maximum) map.delete(map.keys().next().value!);
}

// Retain a local fallback when the named cache is unavailable.
export function createBackfillHistory() {
  const users = new Map<string, UserProgress>();
  return (userId: string, request: Request): BackfillHistory => {
    const state = users.get(userId) ?? { cursor: { position: 0, isolateFailure: false }, until: new Map<string, number>() };
    users.delete(userId);
    users.set(userId, state);
    limit(users, 512);
    return history(state, request, userId);
  };
}

function history(state: UserProgress, request: Request, userId: string) {
  let opened: Promise<Cache> | undefined;
  const cache = () => opened ??= caches.open("phrase-coverage-v1");
  const url = (key: string) => new URL("/.phrase-coverage/" + key, request.url).href;
  const cursorKey = backfillKey(userId).then(key => "cursor/" + key);
  async function put(key: string, value: string) {
    if (typeof caches === "undefined") return;
    try {
      await (await cache()).put(url(key), new Response(value, {
        headers: { "Cache-Control": "public, max-age=" + coveredSeconds },
      }));
    } catch {
      // The local cursor and suppression remain available.
    }
  }
  return {
    // A numeric row position and a flag are enough to continue in a fresh isolate.
    // Never cache the learner identifier, phrase identifier or card content.
    async resume() {
      if (typeof caches === "undefined") return state.cursor;
      try {
        const response = await (await cache()).match(url(await cursorKey));
        const saved = await response?.json<Cursor>();
        if (saved && Number.isSafeInteger(saved.position) && typeof saved.isolateFailure === "boolean") {
          state.cursor = saved;
        }
      } catch {
        // A missing or unreadable cursor can only cause a rescan.
      }
      return state.cursor;
    },
    async advance(position: number, isolateFailure: boolean) {
      if (position === state.cursor.position && isolateFailure === state.cursor.isolateFailure) return;
      state.cursor = { position, isolateFailure };
      await put(await cursorKey, JSON.stringify(state.cursor));
    },
    async skip(key: string, hasSiblingTranslation: boolean) {
      if ((state.until.get(key) ?? 0) > Date.now()) return true;
      if (!hasSiblingTranslation || typeof caches === "undefined") return false;
      try {
        return Boolean(await (await cache()).match(url(key)));
      } catch {
        return false;
      }
    },
    async remember(key: string, reason: "covered" | "retry") {
      state.until.set(key, Date.now() + (reason === "retry" ? retryMs : coveredSeconds * 1000));
      limit(state.until, 128);
      if (reason === "covered") await put(key, "1");
    },
  };
}
