import { onForeground } from "./foreground.ts";
import type { VoicePreference } from "./contract.ts";

const maxBytes = 50_000_000;
const maxAge = 30 * 86_400_000;
type Entry = { key: string; account: string; chat: string; size: number; created: number; played: number };

export function audioKey(account: string, chat: string, message: string, { voice, speed }: VoicePreference) {
  return JSON.stringify(["kokoro-fp32-v1", account, chat, message, voice, speed]);
}

export function expiredKeys(items: Entry[], now: number) {
  let total = 0;
  const remove = [];
  for (const item of items.sort((a, b) => b.played - a.played)) {
    if (item.created <= now - maxAge || (total += item.size) > maxBytes) remove.push(item.key);
  }
  return remove;
}

type Pending = { account: string; chat: string; since: number };
const pendingSaves = new Set<Pending>();
// Comparable across tabs, with enough precision for short-lived transfers.
const timestamp = () => performance.timeOrigin + performance.now();

// Other tabs can reject late results without keeping IDs of deleted chats.
// Locally we can also preserve pending work for unaffected conversations.
function clearPending(owner: IDBObjectStore, cutoff: number, account: string, chat?: string) {
  const at = timestamp();
  owner.put(at, "clearedAt");
  if (!chat) return;
  for (const job of pendingSaves) {
    if (job.account === account && job.chat !== chat && job.since >= cutoff) job.since = at;
  }
}

type Action =
  | { kind: "refresh" }
  | { kind: "session"; account: string | null }
  | { kind: "clear"; account: string; chat?: string }
  | { kind: "read" | "played"; account: string; key: string; created: number }
  | { kind: "write"; job: Pending; key: string; blob: Blob; source: Blob; signal: AbortSignal };

let entries = new Map<string, Entry>();
const versions = new WeakMap<Blob, number>();
const unavailable = new Map<string, number>();
const listeners = new Set<() => void>();
let unsubscribe: (() => void) | undefined;
let session: { account: string | null; pending: Promise<boolean> } | undefined;

export function observeAudio(listener: () => void) {
  listeners.add(listener);
  if (listeners.size === 1) {
    unsubscribe = onForeground(() => { void update({ kind: "refresh" }).catch(() => undefined); });
  }
  return () => {
    listeners.delete(listener);
    if (!listeners.size) unsubscribe?.();
  };
}
export type AudioStatus = "missing" | "available" | "unavailable";
export function audioStatus(key: string): AudioStatus {
  const row = entries.get(key);
  if (!row) return "missing";
  return unavailable.get(key) === row.created ? "unavailable" : "available";
}
export function cacheBytes(account: string) {
  let bytes = 0;
  for (const entry of entries.values()) if (entry.account === account) bytes += entry.size;
  return bytes;
}

// Keep lightweight metadata apart from binary data. Session changes and eviction
// commit atomically with writes, including those finishing in another tab.
async function update(action: Action) {
  if (typeof indexedDB === "undefined") throw new Error("Audio storage unavailable");
  return new Promise<Blob | undefined>((resolve, reject) => {
    const open = indexedDB.open("unmumble-chat-audio", 1);
    let expired = false;
    let active: IDBTransaction | undefined;
    const timeout = setTimeout(() => {
      expired = true;
      try { active?.abort(); } catch { /* The transaction may have just finished. */ }
      reject(new Error("Audio storage unavailable"));
    }, 5000);
    open.onupgradeneeded = () => {
      for (const name of ["meta", "audio", "owner"]) open.result.createObjectStore(name);
    };
    open.onerror = () => { clearTimeout(timeout); reject(open.error); };
    open.onsuccess = () => {
      const db = open.result;
      if (expired) return db.close();
      try {
        active = db.transaction(["meta", "audio", "owner"], action.kind === "read" ? "readonly" : "readwrite");
      } catch (error) {
        clearTimeout(timeout);
        reject(error);
        return;
      } finally { db.close(); }
      const tx = active;
      const meta = tx.objectStore("meta");
      const audio = tx.objectStore("audio");
      const owner = tx.objectStore("owner");
      const identity = owner.get("current");
      let clip: Blob | undefined;
      let written: Entry | undefined;
      let snapshot: Map<string, Entry> | undefined;
      tx.onabort = () => { clearTimeout(timeout); reject(tx.error); };
      tx.oncomplete = () => {
        clearTimeout(timeout);
        if (expired) return;
        if (written && action.kind === "write") versions.set(action.source, written.created);
        if (snapshot) {
          entries = snapshot;
          for (const [key, created] of unavailable) if (entries.get(key)?.created !== created) unavailable.delete(key);
          for (const listener of listeners) listener();
        }
        resolve(clip);
      };
      // Showing a player must not scan the history, notify other cards or
      // change the eviction order. Only actual playback updates the LRU.
      if (action.kind === "read" || action.kind === "played") {
        const record = meta.get(action.key);
        record.onsuccess = () => {
          const row: Entry | undefined = record.result;
          const now = Date.now();
          if (identity.result !== action.account || row?.account !== action.account
            || row.created !== action.created || row.created <= now - maxAge) return;
          if (action.kind === "played") {
            meta.put({ ...row, played: now }, action.key);
            return;
          }
          const file = audio.get(action.key);
          file.onsuccess = () => {
            if (file.result instanceof Blob && file.result.size === row.size && row.size > 0) clip = file.result;
          };
        };
        return;
      }
      const cleared = action.kind === "clear" || action.kind === "write" ? owner.get("clearedAt") : undefined;
      const records = meta.getAll();
      records.onsuccess = () => {
        const now = Date.now();
        const account = action.kind === "refresh" ? identity.result :
          action.kind === "write" ? action.job.account : action.account;
        const next = new Map((records.result as Entry[]).map(row => [row.key, row]));
        snapshot = next;
        const drop = (key: string) => {
          next.delete(key);
          meta.delete(key);
          audio.delete(key);
        };
        if (action.kind !== "session" && identity.result !== session?.account) session = undefined;
        if (action.kind === "session") {
          if (identity.result !== undefined && identity.result !== account) owner.put(timestamp(), "clearedAt");
          owner.put(account, "current");
        } else if (identity.result !== account) return;
        const cutoff = cleared?.result ?? 0;
        if (action.kind === "clear") clearPending(owner, cutoff, action.account, action.chat);
        for (const row of next.values()) {
          if (row.account !== account || row.created <= now - maxAge
            || (action.kind === "clear" && (!action.chat || action.chat === row.chat))) drop(row.key);
        }
        if (action.kind === "refresh") {
          // Other tabs may have cleared one clip or the whole cache. Read keys only.
          const keys = audio.getAllKeys();
          keys.onsuccess = () => {
            const available = new Set(keys.result);
            for (const key of next.keys()) if (!available.has(key)) drop(key);
          };
        } else if (action.kind === "write") {
          const { key, blob, job } = action;
          if (!pendingSaves.has(job) || job.since < cutoff || action.signal.aborted || blob.size > maxBytes) return;
          const entry = { key, account: job.account, chat: job.chat, size: blob.size, created: now, played: now };
          written = entry;
          next.set(key, entry);
          meta.put(entry, key);
          audio.put(blob, key);
          for (const old of expiredKeys([...next.values()], now)) drop(old);
        }
      };
    };
  });
}

// Private browsing or a full disk must never block sign-in or playback.
export function audioSession(account: string | null) {
  if (account && session?.account === account && [...entries.values()].every(row => row.created > Date.now() - maxAge)) {
    return session.pending;
  }
  if (session?.account !== account) {
    pendingSaves.clear();
    entries.clear();
    unavailable.clear();
    for (const listener of listeners) listener();
  }
  const pending = update({ kind: "session", account }).then(() => true).catch(() => {
    if (session?.pending === pending) session = undefined;
    return false;
  });
  session = { account, pending };
  return pending;
}
export function clearAudio(account: string, chat?: string) {
  return update({ kind: "clear", account, chat });
}
export async function readAudio(account: string, key: string) {
  const row = entries.get(key);
  if (row?.account !== account || audioStatus(key) !== "available") return;
  const clip = await update({ kind: "read", account, key, created: row.created }).catch(() => undefined);
  if (session?.account !== account || entries.get(key)?.created !== row.created) return;
  const expired = row.created <= Date.now() - maxAge;
  if (!clip || expired) {
    entries.delete(key);
    for (const listener of listeners) listener();
    if (expired) void update({ kind: "refresh" }).catch(() => undefined);
    return;
  }
  versions.set(clip, row.created);
  return clip;
}
export function markAudioPlayed(account: string, key: string, clip: Blob) {
  const row = entries.get(key);
  if (row?.account !== account || versions.get(clip) !== row.created) return;
  return update({ kind: "played", account, key, created: row.created }).catch(() => undefined);
}
// A decoder failure can be temporary. Hide this version for the current
// session only, leaving the stored clip and later replacements intact.
export function invalidateAudio(account: string, key: string, clip: Blob) {
  const row = entries.get(key);
  if (row?.account !== account || versions.get(clip) !== row.created) return;
  unavailable.set(key, row.created);
  for (const listener of listeners) listener();
}
export function prepareAudioSave(account: string, chat: string, key: string, signal: AbortSignal) {
  const job = { account, chat, since: timestamp() };
  pendingSaves.add(job);
  return {
    save: (blob: Blob, source: Blob) => update({ kind: "write", job, key, blob, source, signal }).catch(() => undefined),
    release: () => pendingSaves.delete(job),
  };
}
