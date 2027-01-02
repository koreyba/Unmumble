import { languageKey, studyFetch } from "@/lib/learning-language";
import { useCallback, useEffect, useRef, useState } from "react";
import { getBrowserTimeZone } from "@/app/components/workspace/practice-memory-client";
import { readAccountSession } from "@/lib/client-session";
import { markProgressViewed, type Feedback } from "@/lib/progress/feedback";
import { achievement, milestone } from "@/lib/progress/milestones";
import { STAR_BONUS, type LeagueChange, type ProgressResponse } from "@/lib/progress/model";

type Change = { goal: number } | LeagueChange;
type Snapshot = ProgressResponse & { accountId: string; feedback?: Feedback };

// Keep only a timestamp in this tab. The server remains the source of truth
// when a learner follows a native link before their save has settled.
const PENDING = languageKey("unmumble.progressPending");
function pendingWrite(stamp?: string) {
  try {
    if (stamp) sessionStorage.setItem(PENDING, stamp);
    return sessionStorage.getItem(PENDING);
  } catch { return null; }
}

function clearPending(stamp: string) {
  try {
    if (pendingWrite() === stamp) sessionStorage.removeItem(PENDING);
  } catch { /* Optional storage. */ }
}

class SessionChanged extends Error {}

async function requestProgress(accountId: string, signal: AbortSignal, change?: Change | { claim: true }): Promise<Snapshot> {
  const zone = encodeURIComponent(getBrowserTimeZone() ?? "UTC");
  const response = await studyFetch(`/api/progress?timeZone=${zone}&milestones=2`, {
    cache: "no-store", signal,
    ...(change && {
      method: "POST",
      keepalive: !("claim" in change),
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ accountId, ...change }),
    }),
  });
  if (response.status === 401 || response.status === 409) throw new SessionChanged();
  if (!response.ok) throw new Error("Progress request failed");
  const data = await response.json() as ProgressResponse;
  // A rollback can leave a newer OTA talking to the three-slot server.
  const { personal } = data;
  if (personal.badges.some(b => b.next === null || (b.stars === 2 && b.next === milestone(b.id, 4)))) {
    personal.badges = personal.badges.map(b => achievement(b.id, b.count, b.stars === 3 ? 4 : b.stars));
    const total = personal.badges.reduce((sum, badge) => sum + badge.stars, 0);
    personal.xp += (total - personal.stars) * STAR_BONUS;
    personal.stars = total;
  }
  let feedback: Feedback | undefined;
  if (!signal.aborted && !data.readOnly && change && "claim" in change) {
    try {
      feedback = markProgressViewed(accountId, data.personal, localStorage);
    } catch { /* Storage is optional. Keep the final values visible without entrance effects. */ }
  }
  return { ...data, accountId, feedback };
}

export function useProgress() {
  const [snapshot, setSnapshot] = useState<Snapshot | null>();
  const [visit, setVisit] = useState(0);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<"load" | "goal" | "league">();
  const active = useRef<AbortController | null>(null);

  const writing = useRef(false);
  const reload = useRef(false);
  const keyboard = useRef<HTMLButtonElement | null>(null);

  useEffect(() => {
    if (saving || !keyboard.current) return;
    if (document.activeElement === document.body) keyboard.current.focus({ preventScroll: true });
    keyboard.current = null;
  }, [saving]);

  const refresh = useCallback(async () => {
    if (writing.current) {
      reload.current = true;
      return;
    }
    active.current?.abort();
    setSaving(true);
    const controller = new AbortController();
    active.current = controller;
    try {
      const session = await readAccountSession();
      if (controller.signal.aborted) return;
      setSnapshot(current => current?.accountId === session?.id ? current : undefined);
      const next = session && await requestProgress(session.id, controller.signal,
        session.id.startsWith("demo:") ? undefined : { claim: true });
      if (!controller.signal.aborted) {
        setSnapshot(next);
        setVisit(value => value + 1);
        setError(undefined);
      }
    } catch {
      if (!controller.signal.aborted) {
        setSnapshot(undefined);
        setError("load");
      }
    } finally {
      if (active.current === controller) {
        active.current = null;
        setSaving(false);
      }
    }
  }, []);

  useEffect(() => {
    const timer = window.setTimeout(() => void refresh(), 0);
    // Reconcile an interrupted save after Back without repeating the mutation.
    const stamp = pendingWrite();
    const age = Date.now() - Number(stamp);
    const reconcile = stamp && age >= 0 && age < 8000 ? [1800, 5000].map(delay =>
      window.setTimeout(() => {
        if (stamp !== pendingWrite()) return;
        void refresh();
        if (delay === 5000) clearPending(stamp);
      }, delay)
    ) : [];
    function onReturn() {
      if (document.visibilityState === "visible") void refresh();
    }
    document.addEventListener("visibilitychange", onReturn);
    return () => {
      window.clearTimeout(timer);
      reconcile.forEach(id => window.clearTimeout(id));
      document.removeEventListener("visibilitychange", onReturn);
      active.current?.abort();
      active.current = null;
    };
  }, [refresh]);

  async function save(change: Change) {
    if (active.current || !snapshot || snapshot.readOnly) return;
    const controller = new AbortController();
    active.current = controller;
    writing.current = true;
    const stamp = pendingWrite(String(Date.now()));
    const opener = document.activeElement;
    if (opener instanceof HTMLButtonElement && opener.matches(":focus-visible")) keyboard.current = opener;
    setSaving(true);
    setError(undefined);
    try {
      const next = await requestProgress(snapshot.accountId, controller.signal, change);
      if (!controller.signal.aborted) {
        // Navigation can reject fetch even if the server commits. Only a
        // confirmed response lets us skip reconciliation on the next visit.
        if (stamp) clearPending(stamp);
        setSnapshot(next);
      }
    } catch (reason) {
      if (reason instanceof SessionChanged) reload.current = true;
      else if (!controller.signal.aborted) setError("goal" in change ? "goal" : "league");
    } finally {
      writing.current = false;
      if (active.current === controller) {
        active.current = null;
        if (reload.current) {
          reload.current = false;
          void refresh();
        } else setSaving(false);
      }
    }
  }

  return { snapshot, saving, save, error, refresh, visit };
}
