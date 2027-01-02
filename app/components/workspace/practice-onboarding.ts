import { clientLanguage, languages } from "@/lib/learning-language";
import { useEffect, useRef, useState } from "react";
import { accountSession, type AccountSessionUser } from "@/lib/client-session";
import { needsTour, saveResult } from "@/public/tour-status";

type Entry = { user: AccountSessionUser | null; tour: boolean; saveFailed?: boolean };

export function useWorkspaceEntry(practice: boolean, replay: boolean) {
  const [entry, setEntry] = useState<Entry>();
  useEffect(() => {
    let active = true;
    void accountSession().then(async user => {
      if (!active) return;
      const course = languages[clientLanguage()];
      if (user && !practice && !course.catalog) {
        window.location.replace("/practice");
        return;
      }
      // Finish the requested action first. The tour stays pending for the next ordinary visit.
      const params = new URLSearchParams(location.search);
      const reminder = params.get("tab") === "review" && params.get("from") === "reminder";
      const eligible = practice && course.tours && user && !params.has("save") && !reminder;
      const tour = Boolean(eligible && (replay || await needsTour("practice", user.id)));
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

export function useTourResult(accountId: string, complete: boolean, onExit: (saved: boolean) => void) {
  const completion = useRef<Promise<boolean> | null>(null);
  const leaving = useRef(false);
  useEffect(() => {
    // Reaching the summary counts even when the learner closes the tab there.
    if (complete) completion.current ??= saveResult("practice", accountId, "completed");
  }, [accountId, complete]);

  return async function leave(action: "later" | "skip" | "finish" | "replay") {
    if (leaving.current) return;
    leaving.current = true;
    if (action === "later") return onExit(true);
    const saved = complete
      ? await completion.current || await saveResult("practice", accountId, "completed")
      : await saveResult("practice", accountId, "skipped");
    if (action === "replay") location.replace("/practice?tour=1");
    else onExit(saved);
  };
}
