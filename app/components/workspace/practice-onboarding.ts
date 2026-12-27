import { useEffect, useRef, useState } from "react";
import { accountSession, type AccountSessionUser } from "@/lib/client-session";

const endpoint = "/api/settings/practice-tour";

async function needsTour(accountId: string) {
  try {
    const response = await fetch(endpoint, { cache: "no-store", signal: AbortSignal.timeout(5000) });
    if (!response.ok) return false;
    const data = await response.json() as { accountId?: string; status?: string };
    return data.accountId === accountId && data.status === "pending";
  } catch {
    // A settings outage should never prevent access to the user's real list.
    return false;
  }
}

type Entry = { user: AccountSessionUser | null; tour: boolean; saveFailed?: boolean };

export function useWorkspaceEntry(practice: boolean, replay: boolean) {
  const [entry, setEntry] = useState<Entry>();
  useEffect(() => {
    let active = true;
    void accountSession().then(async user => {
      if (!active) return;
      // A login that resumes a pending save must finish that action first.
      const eligible = practice && user && !new URLSearchParams(location.search).has("save");
      const tour = Boolean(eligible && (replay || await needsTour(user.id)));
      if (active) setEntry({ user, tour });
    });
    return () => { active = false; };
  }, [practice, replay]);

  function exitTour(saved: boolean) {
    history.replaceState(history.state, "", "/practice");
    // Remount the real workspace even if a failed write leaves the tour pending.
    setEntry({ user: entry?.user ?? null, tour: false, saveFailed: !saved });
  }
  return { entry, exitTour };
}

async function saveResult(accountId: string, status: "skipped" | "completed") {
  try {
    const response = await fetch(endpoint, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ accountId, status }),
      keepalive: true,
      signal: AbortSignal.timeout(5000),
    });
    return response.ok;
  } catch {
    return false;
  }
}

export function useTourResult(accountId: string, complete: boolean, onExit: (saved: boolean) => void) {
  const completion = useRef<Promise<boolean> | null>(null);
  const leaving = useRef(false);
  useEffect(() => {
    // Reaching the summary counts even when the learner closes the tab there.
    if (complete) completion.current ??= saveResult(accountId, "completed");
  }, [accountId, complete]);

  return async function leave(replay = false) {
    if (leaving.current) return;
    leaving.current = true;
    const saved = complete
      ? await completion.current || await saveResult(accountId, "completed")
      : await saveResult(accountId, "skipped");
    if (replay) location.replace("/practice?tour=1");
    else onExit(saved);
  };
}
