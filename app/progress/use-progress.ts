import { useCallback, useEffect, useRef, useState } from "react";
import { getBrowserTimeZone } from "@/app/components/workspace/practice-memory-client";
import { accountSession, waitForProgressVisit } from "@/lib/client-session";
import type { ProgressResponse } from "@/lib/progress/model";

type Change = { goal: number } | { joined: boolean };
type Snapshot = ProgressResponse & { accountId: string };

class SessionChanged extends Error {}

async function requestProgress(accountId: string, signal: AbortSignal, change?: Change | { claim: true }): Promise<Snapshot> {
  const zone = encodeURIComponent(getBrowserTimeZone() ?? "UTC");
  const response = await fetch(`/api/progress?timeZone=${zone}`, {
    cache: "no-store", signal,
    ...(change && {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ accountId, ...change }),
    }),
  });
  if (response.status === 401 || response.status === 409) throw new SessionChanged();
  if (!response.ok) throw new Error("Progress request failed");
  const data = await response.json() as ProgressResponse;
  return { ...data, accountId };
}

export function useProgress() {
  const [snapshot, setSnapshot] = useState<Snapshot | null>();
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<"load" | "goal" | "league">();
  const active = useRef<AbortController | null>(null);

  const writing = useRef(false);
  const reload = useRef(false);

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
      const session = await accountSession();
      if (session) await waitForProgressVisit();
      if (controller.signal.aborted) return;
      const next = session && await requestProgress(session.id, controller.signal,
        session.id.startsWith("demo:") ? undefined : { claim: true });
      if (!controller.signal.aborted) {
        setSnapshot(next);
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
    function onReturn() {
      if (document.visibilityState === "visible") void refresh();
    }
    document.addEventListener("visibilitychange", onReturn);
    return () => {
      window.clearTimeout(timer);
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
    setSaving(true);
    setError(undefined);
    try {
      const next = await requestProgress(snapshot.accountId, controller.signal, change);
      if (!controller.signal.aborted) setSnapshot(next);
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

  return { snapshot, saving, save, error, refresh };
}
