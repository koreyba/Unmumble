import type { BackfillHistory } from "@/lib/vocabulary/backfill-translations";

const retryMs = 30_000;
const coveredSeconds = 86_400;
type UserProgress = { after: string; isolateFailure: boolean; until: Map<string, number> };

function limit<T>(map: Map<string, T>, maximum: number) {
  if (map.size > maximum) map.delete(map.keys().next().value!);
}

// The cursor and transient failures are local. Only opaque, versioned "covered"
// markers are shared via the Worker's named cache. Cache misses are always safe.
export function createBackfillHistory() {
  const users = new Map<string, UserProgress>();
  return (userId: string, request: Request): BackfillHistory => {
    const state = users.get(userId) ?? { after: "", isolateFailure: false, until: new Map<string, number>() };
    users.delete(userId);
    users.set(userId, state);
    limit(users, 512);
    return history(state, request);
  };
}

function history(state: UserProgress, request: Request): BackfillHistory {
  let opened: Promise<Cache> | undefined;
  const cache = () => opened ??= caches.open("phrase-coverage-v1");
  const url = (key: string) => new URL("/.phrase-coverage/" + key, request.url).href;
  return {
    get after() { return state.after; },
    set after(value) { state.after = value; },
    get isolateFailure() { return state.isolateFailure; },
    set isolateFailure(value) { state.isolateFailure = value; },
    async skip(key, hasSiblingTranslation) {
      if ((state.until.get(key) ?? 0) > Date.now()) return true;
      if (!hasSiblingTranslation || typeof caches === "undefined") return false;
      try {
        return Boolean(await (await cache()).match(url(key)));
      } catch {
        return false;
      }
    },
    async remember(key, reason) {
      state.until.set(key, Date.now() + (reason === "retry" ? retryMs : coveredSeconds * 1000));
      limit(state.until, 128);
      if (reason === "retry" || typeof caches === "undefined") return;
      try {
        await (await cache()).put(url(key), new Response("1", {
          headers: { "Cache-Control": "public, max-age=" + coveredSeconds },
        }));
      } catch {
        // Local suppression remains available when the cache is unavailable.
      }
    },
  };
}
