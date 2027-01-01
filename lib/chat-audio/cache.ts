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

type Action =
  | { kind: "refresh" }
  | { kind: "session"; account: string | null }
  | { kind: "clear"; account: string; chat?: string }
  | { kind: "read"; account: string; key: string }
  | { kind: "write"; account: string; chat: string; key: string; blob: Blob; signal: AbortSignal };

let entries = new Map<string, Entry>();
const listeners = new Set<() => void>();
let unsubscribe: (() => void) | undefined;
let session: { account: string | null; pending: Promise<Blob | undefined> } | undefined;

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
export function audioCached(key: string) { return entries.has(key); }
export function cacheBytes(account: string) {
  let bytes = 0;
  for (const entry of entries.values()) if (entry.account === account) bytes += entry.size;
  return bytes;
}

// Keep lightweight metadata apart from binary data. Session changes and eviction
// commit atomically with writes, including those finishing in another tab.
async function update(action: Action) {
  if (typeof indexedDB === "undefined") return;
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
        active = db.transaction(["meta", "audio", "owner"], "readwrite");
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
      const records = meta.getAll();
      let clip: Blob | undefined;
      let next: Map<string, Entry>;
      tx.onabort = () => { clearTimeout(timeout); reject(tx.error); };
      tx.oncomplete = () => {
        clearTimeout(timeout);
        if (expired) return;
        entries = next;
        for (const listener of listeners) listener();
        resolve(clip);
      };
      records.onsuccess = () => {
        const now = Date.now();
        const account = action.kind === "refresh" ? identity.result : action.account;
        next = new Map((records.result as Entry[]).map(row => [row.key, row]));
        const drop = (key: string) => {
          next.delete(key);
          meta.delete(key);
          audio.delete(key);
        };
        if (action.kind !== "session" && identity.result !== session?.account) session = undefined;
        if (action.kind === "session") owner.put(account, "current");
        else if (identity.result !== account) return;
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
        } else if (action.kind === "read") {
          const row = next.get(action.key);
          if (!row) return;
          const file = audio.get(row.key);
          file.onsuccess = () => {
            if (!(file.result instanceof Blob)) return drop(row.key);
            clip = file.result;
            row.played = now;
            meta.put(row, row.key);
          };
        } else if (action.kind === "write" && !action.signal.aborted && action.blob.size <= maxBytes) {
          const { key, blob, chat } = action;
          const entry = { key, account: action.account, chat, size: blob.size, created: now, played: now };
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
    entries.clear();
    for (const listener of listeners) listener();
  }
  const pending = update({ kind: "session", account }).catch(() => {
    if (session?.pending === pending) session = undefined;
    return undefined;
  });
  session = { account, pending };
  return pending;
}
export function clearAudio(account: string, chat?: string) {
  return update({ kind: "clear", account, chat });
}
export async function readAudio(account: string, key: string) {
  const clip = await update({ kind: "read", account, key }).catch(() => undefined);
  // A denied or failed read must not leave the user stuck on an unusable Listen button.
  if (!clip && entries.get(key)?.account === account) {
    entries.delete(key);
    for (const listener of listeners) listener();
  }
  return clip;
}
export function saveAudio(account: string, chat: string, key: string, blob: Blob, signal: AbortSignal) {
  return update({ kind: "write", account, chat, key, blob, signal }).catch(() => undefined);
}
