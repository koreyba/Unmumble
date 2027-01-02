import { practicePath } from "@/lib/course-navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { isPracticeTab, practiceTabs, type Phrase, type PhraseStatus, type Surface } from "./model";
import { finishPendingSave, pendingSave, type PendingSave } from "@/lib/pending-save";
import { mergeGuestCatalog } from "@/lib/catalog/guest-catalog";
import type { AccountSessionUser } from "@/lib/client-session";
import { createGuestLibrary } from "@/lib/guest-library";
import { createAccountFetch, fetchCatalog, fetchPhrases, type CatalogCard } from "./workspace-client";

type Options = {
  surface: Surface;
  tour: boolean;
  sessionUser?: AccountSessionUser | null;
  onAccountChange: () => void;
  loadReviewBoard: () => Promise<void>;
  restorePractice: () => void;
  selectTab: (tab: PhraseStatus) => void;
};

export function useWorkspaceData({
  surface, tour, sessionUser, onAccountChange, loadReviewBoard, restorePractice, selectTab,
}: Options) {
  const returnTo = `/${surface}`;
  const [allPhrases, setPhrases] = useState<Phrase[]>([]);
  const [catalogCards, setCatalogCards] = useState<CatalogCard[]>([]);
  const [pendingSaveItem, setPendingSaveItem] = useState<PendingSave | null>(null);
  const [loading, setLoading] = useState(!tour);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [noticeText, setNotice] = useState("");
  const [viewer, setViewer] = useState<AccountSessionUser | null>(tour ? sessionUser ?? null : null);
  const accountFetch = useMemo(() => createAccountFetch(sessionUser?.id, onAccountChange), [sessionUser?.id, onAccountChange]);
  const activeLoad = useRef<AbortController | null>(null);
  const owner = useRef<AccountSessionUser | null>(null);

  const loadGuestCatalog = useCallback(async (signal: AbortSignal) => {
    const next = createGuestLibrary();
    try {
      const cards = await fetchCatalog(signal);
      if (signal.aborted) return;
      setCatalogCards(cards);
      setPhrases(mergeGuestCatalog(next, cards, []));
    } catch (reason) {
      if (signal.aborted) return;
      setPhrases([]);
      setError(reason instanceof Error ? reason.message : "Could not load the connected-speech catalog.");
    } finally {
      if (!signal.aborted) setLoading(false);
    }
  }, []);

  const loadAccount = useCallback(async (account: AccountSessionUser) => {
    if (owner.current?.id !== account.id) return;
    activeLoad.current?.abort();
    const controller = new AbortController();
    activeLoad.current = controller;
    setViewer(account);
    setLoading(true);
    try {
      const data = await fetchPhrases(accountFetch, account, controller.signal);
      if (controller.signal.aborted) return;
      setViewer(data.viewer);
      setPhrases(data.phrases);
    } catch (reason) {
      if (controller.signal.aborted) return;
      if (reason instanceof Error && reason.message === "repeat.accountChanged") {
        onAccountChange();
        return;
      }
      setError(reason instanceof Error ? reason.message : "Could not load account phrases.");
    } finally {
      if (!controller.signal.aborted) setLoading(false);
    }
    // A tab switch during this request waits for the account check. Review
    // can still serve the queue if only the phrase list was unavailable.
    if (surface === "practice") void loadReviewBoard();
  }, [accountFetch, loadReviewBoard, onAccountChange, surface]);

  useEffect(() => {
    if (tour || sessionUser === undefined) return;
    const controller = new AbortController();
    owner.current = sessionUser;
    const timer = window.setTimeout(async () => {
      if (surface === "practice") restorePractice();
      const { save, unavailable } = surface === "practice"
        ? pendingSave("/practice", Boolean(sessionUser))
        : { save: null, unavailable: false };
      if (!sessionUser) {
        if (surface === "library") void loadGuestCatalog(controller.signal);
        else {
          setPendingSaveItem(save);
          setLoading(false);
        }
        return;
      }
      if (unavailable) setError("preview.saveUnavailable");
      const query = new URLSearchParams(window.location.search);
      if (query.has("signedIn")) {
        const tab = query.get("tab");
        const destination = surface === "practice" && isPracticeTab(tab) ? practicePath(tab) : returnTo;
        window.history.replaceState(null, "", destination);
      }
      if (save) {
        try {
          const { status, exampleFailed, notice: savedNotice } = await finishPendingSave(save, accountFetch);
          if (controller.signal.aborted) return;
          selectTab(practiceTabs.find(({ id }) => id === status)?.id ?? "to_learn");
          if (exampleFailed) setError("trainer.updateError");
          else if (savedNotice) setNotice(savedNotice);
        } catch {
          if (controller.signal.aborted) return;
          setError("practice.saveError");
        }
      }
      void loadAccount(sessionUser);
    }, 0);
    return () => {
      window.clearTimeout(timer);
      owner.current = null;
      controller.abort();
      activeLoad.current?.abort();
    };
  }, [accountFetch, loadAccount, loadGuestCatalog, restorePractice, returnTo, selectTab, surface, tour, sessionUser]);

  function isCurrentAccount() {
    return Boolean(viewer && viewer.id === owner.current?.id);
  }

  return {
    accountFetch, isCurrentAccount, allPhrases, setPhrases, catalogCards, pendingSaveItem, viewer, loading, loadAccount, returnTo,
    busyId, setBusyId, error, setError, noticeText, setNotice,
  };
}

export type WorkspaceData = ReturnType<typeof useWorkspaceData>;
