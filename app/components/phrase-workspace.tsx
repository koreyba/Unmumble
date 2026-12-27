"use client";

import "../styles/workspace.css";
import "../styles/library-focus.css";
import "../styles/repeat.css";
import { type Translate, useTranslate } from "@/app/components/interface-language";
import { type CSSProperties, FormEvent, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { listenHref } from "@/app/components/focus-view";
import { GuestSignInLink } from "@/app/components/default-account-widget";
import { PracticePhraseGrid } from "@/app/components/practice-phrase-grid";
import { SignedInSiteAccount } from "@/app/components/signed-in-site-account";
import { SiteNavigation } from "@/app/components/site-navigation";
import { BottomSheet, Button, ButtonLink, ChipButton, CloseIcon, EmptyState, Field, ListSkeleton, Notice, PlayIcon, SelectInput } from "@/app/components/ui";
import { CatalogGroup } from "@/app/components/workspace/catalog-group";
import { FilterPanel, FocusFilterButton, FocusSortButton, MechanismHelp, MobileFilterButton, mechanismChips } from "@/app/components/workspace/filter-panel";
import { LibraryToolbar } from "@/app/components/workspace/library-toolbar";
import {
  buildTrainerHref,
  catalogSortOptions,
  comparePhrases,
  mechanismChoices,
  phraseDetail,
  practiceFormatTabs,
  practiceSortOptions,
  practiceTabs,
  type Phrase,
  type PhraseSort,
  type PhraseStatus,
  type PracticeSource,
} from "@/app/components/workspace/model";
import { PhraseOptionsSheet } from "@/app/components/workspace/phrase-options-sheet";
import { PhraseEditor, type PhraseEdit } from "@/app/components/workspace/phrase-editor";
import { usePhraseSpeech } from "@/app/components/workspace/use-phrase-speech";
import { PhraseRow } from "@/app/components/workspace/phrase-row";
import { PracticeEmpty } from "@/app/components/workspace/practice-empty";
import { PracticeForm } from "@/app/components/workspace/practice-form";
import { currentTourStep, PracticeTour, swipeDirection, TOUR_EXAMPLE, tourEntry } from "@/app/components/workspace/practice-tour";
import { PracticeTabs } from "@/app/components/workspace/practice-tabs";
import { RepeatPanel } from "@/app/components/workspace/repeat-panel";
import { openGuestReview } from "@/app/components/workspace/guest-review-client";
import { getBrowserTimeZone, practiceMemoryUrl, type PracticeRequest, requestPracticeJson } from "@/app/components/workspace/practice-memory-client";
import { translateExamples } from "@/app/components/workspace/repeat-format";
import type { ReviewBoard } from "@/lib/vocabulary/spaced-repetition";
import { type DropOrigin, type DropPosition, usePracticeDrag } from "@/app/components/workspace/use-practice-drag";
import { rowFlyOrigin, usePracticeMotion } from "@/app/components/workspace/use-practice-motion";
import { UNDO_MS, useSwipeRemoval } from "@/app/components/workspace/use-swipe-removal";
import { readMigratedStorage, writeMigratedStorage } from "@/lib/browser-storage";
import type { CatalogAnalysis } from "@/lib/catalog/catalog-api";
import { mergeGuestCatalog } from "@/lib/catalog/guest-catalog";
import {
  CONNECTED_SPEECH_MECHANISMS,
  LEGACY_PRESET_PHRASES,
  PRACTICE_FORMATS,
  type ConnectedSpeechMechanism,
  type PracticeFormat,
} from "@/lib/catalog/connected-speech-catalog";
import { accountSession, type AccountSessionUser } from "@/lib/client-session";
import {
  GUEST_LIBRARY_STORAGE_KEY,
  LEGACY_GUEST_LIBRARY_STORAGE_KEYS,
  addGuestPhrase,
  createGuestLibrary,
  editGuestPhrase,
  guestPhraseForSave,
  normalizeGuestLibrary,
  removeGuestPhrase,
  setGuestPhraseStatus,
  type GuestLibraryState,
} from "@/lib/guest-library";
import { filterPracticePhrases } from "@/lib/practice-list";
import {
  groupPracticePhrasesByTime,
  isPracticeTimeBucket,
  planPracticeTimeReorder,
  practiceTimeBucket,
  type PracticeTimeBucket,
} from "@/lib/practice-time-groups";
import { normalizeVocabularyTarget } from "@/lib/vocabulary/contracts";
import { findCard, translationKey, translationMatch } from "@/lib/vocabulary/card-match";

type PhrasesResponse = { phrases: Phrase[]; user?: Viewer; error?: string };
type CatalogCard = { id: string; text: string; sourceType: "catalog"; analysis: CatalogAnalysis };
type CatalogResponse = { cards?: CatalogCard[]; error?: string };
type PhraseMutationResponse = {
  id?: string;
  status?: PhraseStatus;
  translation?: string;
  context?: string;
  created_at?: string;
  updated_at?: string;
  error?: string;
  created?: boolean;
  translationPending?: boolean;
};
type Viewer = AccountSessionUser;

const PHRASE_SORT_STORAGE_KEY = "unmumble-library-sort-v1";
const PRACTICE_TAB_STORAGE_KEY = "unmumble-practice-tab-v1";
const PRACTICE_COLLAPSED_STORAGE_KEY = "unmumble-practice-collapsed-buckets-v1";
const LEGACY_PHRASE_SORT_STORAGE_KEYS = ["listen-to-learn-library-sort-v1"] as const;

function resultCount(t: Translate, count: number, noun: "phrase" | "card") {
  if (noun === "card") return t(count === 1 ? "library.card" : "library.cards", { count });
  return t(count === 1 ? "practice.one" : "practice.count", { count });
}

function showResults(t: Translate, count: number, cards: boolean) {
  if (cards) return t(count === 1 ? "library.showCard" : "library.showCards", { count });
  return t(count === 1 ? "library.showPhrase" : "library.showPhrases", { count });
}

export function PhraseWorkspace({ surface, focus = false, tour = false }: { surface: "library" | "practice"; focus?: boolean; tour?: boolean }) {
  const t = useTranslate();
  const returnTo = `/${surface}`;
  const defaultSort = surface === "library" ? "recommended" : "added_desc";
  const [allPhrases, setPhrases] = useState<Phrase[]>([]);
  const [catalogCards, setCatalogCards] = useState<CatalogCard[]>([]);
  const [mode, setMode] = useState<"guest" | "account">("guest");
  const [guestLibrary, setGuestLibrary] = useState<GuestLibraryState>(() => createGuestLibrary());
  const [activeTab, setActiveTab] = useState<PhraseStatus>(
    tour ? "to_learn" : surface === "practice" ? "learning_now" : "pick",
  );
  const [reviewOpen, setReviewOpen] = useState(false);
  const [reviewBoard, setReviewBoard] = useState<ReviewBoard | null>(null);
  const [reviewLoading, setReviewLoading] = useState(false);
  const [reviewError, setReviewError] = useState("");
  const [loading, setLoading] = useState(true);
  const [listened, setListened] = useState(false);
  const [restored, setRestored] = useState(false);
  const [tourRevealed, setTourRevealed] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [noticeText, setNotice] = useState("");
  const [customText, setCustomText] = useState("");
  const [phraseSort, setPhraseSort] = useState<PhraseSort>(defaultSort);
  const [activeFormat, setActiveFormat] = useState<PracticeFormat>("atom");
  const speech = usePhraseSpeech(surface === "practice" ? (reviewOpen ? "review" : activeTab) : activeFormat);
  const [selectedMechanisms, setSelectedMechanisms] = useState<Set<ConnectedSpeechMechanism>>(new Set());
  const [openHelpKey, setOpenHelpKey] = useState<string | null>(null);
  const [practiceSources, setPracticeSources] = useState<Set<PracticeSource>>(new Set(["catalog", "custom"]));
  const [catalogSearch, setCatalogSearch] = useState("");
  const [practiceSearch, setPracticeSearch] = useState("");
  const [recentlyAdded, setRecentlyAdded] = useState<string | null>(null);
  const [mobileFilterOpen, setMobileFilterOpen] = useState(false);
  const [openMenuPhraseId, setOpenMenuPhraseId] = useState<string | null>(null);
  const [editor, setEditor] = useState<{ phrase: Phrase; adding?: boolean } | null>(null);
  const [collapsedByTab, setCollapsedByTab] = useState<Partial<Record<PhraseStatus, PracticeTimeBucket[]>>>({});
  const practiceSectionRef = useRef<HTMLElement | null>(null);
  const boardRequestSeqRef = useRef(0);
  const boardLoadingRef = useRef(false);
  const boardAbortRef = useRef<AbortController | null>(null);
  const phraseSortReady = useRef(false);
  const [tabResolved, setTabResolved] = useState(tour || surface !== "practice");

  // A fresh in-memory scheduler for each tour, even when the learner is signed in.
  const tourReview = useRef<ReturnType<typeof openGuestReview> | null>(null);
  const getGuestReview = useCallback(() => {
    if (!tour) return openGuestReview();
    tourReview.current ??= import("@/lib/guest-review").then(({ createGuestReview }) =>
      createGuestReview(null, new Date(), { includeExamples: false, autoMoveToLearned: false }));
    return tourReview.current;
  }, [tour]);

  function persistCollapsedByTab(next: Partial<Record<PhraseStatus, PracticeTimeBucket[]>>) {
    setCollapsedByTab(next);
    if (tour) return;
    try {
      window.localStorage.setItem(PRACTICE_COLLAPSED_STORAGE_KEY, JSON.stringify(next));
    } catch {
      // Browser storage is optional; collapse state still works in memory.
    }
  }

  function toggleTimeBucket(bucket: PracticeTimeBucket) {
    const current = collapsedByTab[activeTab] ?? [];
    const nextForTab = current.includes(bucket)
      ? current.filter((item) => item !== bucket)
      : [...current, bucket];
    persistCollapsedByTab({ ...collapsedByTab, [activeTab]: nextForTab });
  }

  function expandTimeBuckets(buckets: Iterable<PracticeTimeBucket>) {
    const toExpand = new Set(buckets);
    const current = collapsedByTab[activeTab] ?? [];
    if (!current.some((bucket) => toExpand.has(bucket))) return;
    persistCollapsedByTab({
      ...collapsedByTab,
      [activeTab]: current.filter((bucket) => !toExpand.has(bucket)),
    });
  }

  const loadReviewBoard = useCallback(async () => {
    boardAbortRef.current?.abort();
    const controller = new AbortController();
    boardAbortRef.current = controller;
    const seq = ++boardRequestSeqRef.current;
    boardLoadingRef.current = true;
    setReviewLoading(true);
    setReviewError("");
    try {
      const data = await requestPracticeJson<ReviewBoard>(
        practiceMemoryUrl(getBrowserTimeZone()),
        { cache: "no-store", signal: controller.signal },
        "repeat.loadError",
      );
      if (!Array.isArray(data.dueToday)) {
        throw new Error("repeat.loadError");
      }
      if (seq === boardRequestSeqRef.current) setReviewBoard(data);
    } catch (reason) {
      if (reason instanceof Error && reason.name === "AbortError") return;
      if (seq === boardRequestSeqRef.current) setReviewError("repeat.loadError");
    } finally {
      if (seq === boardRequestSeqRef.current) {
        boardLoadingRef.current = false;
        setReviewLoading(false);
      }
    }
  }, []);

  const loadGuestReview = useCallback((guestPhrases: Phrase[]) => {
    const seq = ++boardRequestSeqRef.current;
    getGuestReview().then((review) => {
      if (seq !== boardRequestSeqRef.current) return;
      setReviewBoard(review.board(guestPhrases, getBrowserTimeZone()));
      setReviewError("");
    }).catch(() => {
      if (seq === boardRequestSeqRef.current) setReviewError("repeat.loadError");
    });
  }, [getGuestReview]);

  // A guest's Review is worked out from the saved phrases, so it follows every change to them.
  useEffect(() => {
    if (mode === "guest" && surface === "practice" && !loading) loadGuestReview(allPhrases);
  }, [allPhrases, loadGuestReview, loading, mode, surface]);

  const shownReviewBoard = useMemo(() => reviewBoard && translateExamples(reviewBoard, t), [reviewBoard, t]);

  const handleReviewBoardChange = useCallback((next: ReviewBoard) => {
    boardRequestSeqRef.current += 1;
    boardAbortRef.current?.abort();
    boardLoadingRef.current = false;
    setReviewBoard(next);
    setReviewError("");
    setReviewLoading(false);
  }, []);

  const patchReviewBoard = useCallback((patch: (current: ReviewBoard) => ReviewBoard) => {
    setReviewBoard((current) => current && patch(current));
    // A load that started before this change may not include it, so ask again.
    if (boardLoadingRef.current) void loadReviewBoard();
  }, [loadReviewBoard]);

  useEffect(() => () => boardAbortRef.current?.abort(), []);

  function reloadReview() {
    if (mode === "account") void loadReviewBoard();
    else loadGuestReview(allPhrases);
  }

  function selectPracticeTab(nextTab: PhraseStatus | "review") {
    if (nextTab === "review") {
      setReviewOpen(true);
      setNotice("");
      setTabResolved(true);
      reloadReview();
    } else {
      setReviewOpen(false);
      setActiveTab(nextTab);
      setTabResolved(true);
    }
    if (tour) return;
    try {
      window.sessionStorage.setItem(PRACTICE_TAB_STORAGE_KEY, nextTab);
    } catch {
      // The selection still works in memory when browser storage is disabled.
    }
  }

  useEffect(() => {
    if (tour) return;
    const timer = window.setTimeout(() => {
      try {
        const stored = readMigratedStorage(
          window.localStorage,
          PHRASE_SORT_STORAGE_KEY,
          LEGACY_PHRASE_SORT_STORAGE_KEYS,
        );
        const storedSortOptions = surface === "library" ? catalogSortOptions : practiceSortOptions;
        if (storedSortOptions.some((option) => option.value === stored)) {
          setPhraseSort(stored as PhraseSort);
        }
      } catch {
        // Browser storage is optional; the default remains usable.
      } finally {
        phraseSortReady.current = true;
      }
    }, 0);
    return () => window.clearTimeout(timer);
  }, [surface, tour]);

  useEffect(() => {
    if (!phraseSortReady.current) return;
    try {
      writeMigratedStorage(
        window.localStorage,
        PHRASE_SORT_STORAGE_KEY,
        LEGACY_PHRASE_SORT_STORAGE_KEYS,
        phraseSort,
      );
    } catch {
      // Browser storage is optional; the current selection still applies.
    }
  }, [phraseSort]);
  const [viewer, setViewer] = useState<Viewer | null>(null);

  const persistGuestState = useCallback((next: GuestLibraryState) => {
    const normalized = normalizeGuestLibrary(next);
    setMode("guest");
    setViewer(null);
    setGuestLibrary(normalized);
    setPhrases(mergeGuestCatalog(normalized, catalogCards, LEGACY_PRESET_PHRASES));
    if (tour) return;
    try {
      writeMigratedStorage(
        window.localStorage,
        GUEST_LIBRARY_STORAGE_KEY,
        LEGACY_GUEST_LIBRARY_STORAGE_KEYS,
        JSON.stringify(normalized),
      );
    } catch {
      setNotice("Guest progress only lasts while this tab is open because localStorage is unavailable.");
    }
  }, [catalogCards, tour]);

  // Back from the standalone trainer may restore a cached page or mount a fresh one.
  // A fragment survives both paths without storing the demo word in the guest library.
  useEffect(() => {
    if (!tour) return;
    const timer = window.setTimeout(() => {
      const text = new URLSearchParams(window.location.hash.slice(1)).get("resume")?.trim().slice(0, 240);
      if (text) {
        persistGuestState(addGuestPhrase(createGuestLibrary(), tourEntry(text, t)).state);
        setListened(true);
        history.replaceState(history.state, "", location.pathname + location.search);
      }
      setLoading(false);
    }, 0);
    return () => window.clearTimeout(timer);
  }, [persistGuestState, t, tour]);

  const requestGuestReview: PracticeRequest = async <T,>(url: string, init: RequestInit | undefined, fallbackError: string) => {
    const now = tour && reviewBoard ? new Date(reviewBoard.evaluatedAt) : undefined;
    const reply = (await getGuestReview()).handle(url, init, allPhrases, now);
    if (!reply) throw new Error(fallbackError);
    const { move } = reply;
    if (move) persistGuestState(setGuestPhraseStatus(guestLibrary, move.phraseId, move.status, move.updatedAt));
    return reply.data as T;
  };

  // Jump to the next scheduled day only in the isolated demo. The first event
  // enrolled the word, so the two actual ratings are events two and three.
  async function nextTourReview(board: ReviewBoard) {
    const item = board.upcoming[0] ?? board.problematic[0];
    if (!item) return;
    const review = await getGuestReview();
    // Advance across a calendar day even on a 25-hour daylight-saving transition.
    const due = new Date(Math.max(Date.parse(board.evaluatedAt) + 25 * 60 * 60 * 1000,
      Date.parse(item.practice.nextReviewAt)));
    setTourRevealed(false);
    handleReviewBoardChange(review.board(allPhrases, getBrowserTimeZone(), due));
  }

  function onTourBoardChange(board: ReviewBoard) {
    const item = board.upcoming[0] ?? board.problematic[0];
    if (item && item.practice.practiceCount < 3) void nextTourReview(board);
    else handleReviewBoardChange(board);
  }

  const loadGuestState = useCallback(async () => {
    setLoading(true);
    setError("");
    let next = createGuestLibrary();
    try {
      const raw = readMigratedStorage(
        window.localStorage,
        GUEST_LIBRARY_STORAGE_KEY,
        LEGACY_GUEST_LIBRARY_STORAGE_KEYS,
      );
      if (raw) next = normalizeGuestLibrary(JSON.parse(raw));
    } catch {
      setNotice("Could not read guest progress; starting with a clean state.");
    }
    setMode("guest");
    setViewer(null);
    boardRequestSeqRef.current += 1;
    boardAbortRef.current?.abort();
    setReviewBoard(null);
    setReviewError("");
    setReviewLoading(false);
    setGuestLibrary(next);
    try {
      const response = await fetch("/api/catalog");
      const data = await response.json() as CatalogResponse;
      if (!response.ok || !Array.isArray(data.cards)) {
        throw new Error(data.error || "Could not load the connected-speech catalog.");
      }
      setCatalogCards(data.cards);
      setPhrases(mergeGuestCatalog(next, data.cards, LEGACY_PRESET_PHRASES));
    } catch (reason) {
      setPhrases(mergeGuestCatalog(next, [], LEGACY_PRESET_PHRASES));
      setError(reason instanceof Error ? reason.message : "Could not load the connected-speech catalog.");
    } finally {
      setLoading(false);
    }
  }, []);

  const loadAccount = useCallback(async (sessionUser: AccountSessionUser) => {
    setMode("account");
    setViewer(sessionUser);
    setLoading(true);
    try {
      const response = await fetch("/api/phrases", { cache: "no-store" });
      const data = await response.json() as PhrasesResponse;
      if (!response.ok || !Array.isArray(data.phrases)) {
        throw new Error(data.error || "account session unavailable");
      }
      setViewer(data.user || sessionUser);
      setPhrases(data.phrases);
      if (surface === "practice") void loadReviewBoard();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not load account phrases.");
    } finally {
      setLoading(false);
    }
  }, [loadReviewBoard, surface]);


  useEffect(() => {
    if (tour) return;
    const params = new URLSearchParams(window.location.search);
    const signedIn = params.get("signedIn") === "1";
    if (signedIn) window.history.replaceState(null, "", returnTo);

    const timer = window.setTimeout(() => {
      if (surface === "practice") {
        try {
          const stored = window.sessionStorage.getItem(PRACTICE_TAB_STORAGE_KEY);
          if (stored === "review") {
            setReviewOpen(true);
          } else {
            const previous = practiceTabs.find(({ id }) => id === stored);
            if (previous) setActiveTab(previous.id);
          }
        } catch {
          // A new visit starts on Learning Now, even when that queue is empty.
        }
        try {
          const rawCollapsed = window.localStorage.getItem(PRACTICE_COLLAPSED_STORAGE_KEY);
          if (rawCollapsed) {
            const parsed = JSON.parse(rawCollapsed) as Record<string, unknown>;
            if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
              const sanitized: Partial<Record<PhraseStatus, PracticeTimeBucket[]>> = {};
              for (const { id } of practiceTabs) {
                const list = parsed[id];
                if (Array.isArray(list)) {
                  const valid = Array.from(new Set(list.filter(isPracticeTimeBucket)));
                  if (valid.length > 0) sanitized[id] = valid;
                }
              }
              setCollapsedByTab(sanitized);
            }
          }
        } catch {
          // Ignore unreadable collapse preferences.
        }
        setTabResolved(true);
      }
      void accountSession().then((sessionUser) => {
        if (sessionUser) void loadAccount(sessionUser);
        else void loadGuestState();
      });
    }, 0);
    return () => window.clearTimeout(timer);
  }, [loadAccount, loadGuestState, returnTo, surface, tour]);

  useEffect(() => {
    if (tour) return;
    const handleStorage = (event: StorageEvent) => {
      if (
        ![GUEST_LIBRARY_STORAGE_KEY, ...LEGACY_GUEST_LIBRARY_STORAGE_KEYS].includes(event.key || "")
        || mode !== "guest"
      ) return;
      void loadGuestState();
    };
    window.addEventListener("storage", handleStorage);
    return () => window.removeEventListener("storage", handleStorage);
  }, [loadGuestState, mode, tour]);

  const { phrases, pending, queueRemoval, undoRemoval } = useSwipeRemoval(allPhrases, async batch => {
    if (mode === "guest") {
      persistGuestState(batch.reduce((state, phrase) => removeGuestPhrase(state, phrase.id), guestLibrary));
    } else {
      await Promise.all(batch.map(phrase => removePhrase(phrase, true)));
    }
  });
  const notice = tour || pending.length ? "" : noticeText;

  const counts = useMemo(() => Object.fromEntries(
    ["pick", ...practiceTabs.map((tab) => tab.id)].map((status) => [
      status,
      phrases.filter((phrase) => phrase.status === status).length,
    ])
  ) as Record<PhraseStatus, number>, [phrases]);

  // Counts describe the catalog exactly as the list shows it: phrases you already added stay in it.
  const formatCounts = useMemo(() => Object.fromEntries(practiceFormatTabs.map(([kind]) => [
    kind,
    phrases.filter((phrase) => phrase.analysis?.kind === kind).length,
  ])) as Record<PracticeFormat, number>, [phrases]);

  const mechanismCounts = useMemo(() => {
    const formatPhrases = phrases.filter((p) => p.analysis?.kind === activeFormat);
    return Object.fromEntries(mechanismChoices.map(([mech]) => [
      mech,
      formatPhrases.filter((p) => p.analysis?.mechanisms.includes(mech)).length,
    ])) as Record<ConnectedSpeechMechanism, number>;
  }, [activeFormat, phrases]);

  const practiceSourceCounts = useMemo(() => ({
    catalog: phrases.filter((p) => p.status === activeTab && p.sourceType !== "custom").length,
    custom: phrases.filter((p) => p.status === activeTab && p.sourceType === "custom").length,
  }), [activeTab, phrases]);

  const sortedForSurface = useMemo(
    () => phrases
      .filter((phrase) => {
        if (surface === "library") {
          if (phrase.analysis?.kind === activeFormat) {
            if (selectedMechanisms.size > 0 && !phrase.analysis.mechanisms.some((m) => selectedMechanisms.has(m))) {
              return false;
            }
            if (catalogSearch.trim()) {
              const query = catalogSearch.trim().toLocaleLowerCase("en");
              const haystack = `${phrase.text} ${phrase.analysis.pattern} ${phrase.analysis.ipa}`.toLocaleLowerCase("en");
              return haystack.includes(query);
            }
            return true;
          }
          return false;
        }

        if (phrase.status !== activeTab) return false;
        if (practiceSources.size < 2) {
          if (!practiceSources.has("catalog") && phrase.sourceType !== "custom") return false;
          if (!practiceSources.has("custom") && phrase.sourceType === "custom") return false;
        }
        if (selectedMechanisms.size > 0) {
          if (!phrase.analysis || !phrase.analysis.mechanisms.some((m) => selectedMechanisms.has(m))) {
            return false;
          }
        }
        return true;
      })
      .sort((a, b) => comparePhrases(a, b, phraseSort)),
    [activeFormat, activeTab, catalogSearch, phraseSort, phrases, practiceSources, selectedMechanisms, surface]
  );

  const visible = useMemo(
    () => surface === "practice"
      ? filterPracticePhrases(sortedForSurface, practiceSearch)
      : sortedForSurface,
    [practiceSearch, sortedForSurface, surface],
  );

  const libraryGroups = useMemo(() => {
    if (surface !== "library" || (focus && !visible.length)) return [];
    // Spoken forms and real phrases often combine several mechanisms. Present
    // them once, in the chosen order, instead of repeating them in each group.
    if (focus && activeFormat !== "atom" && !catalogSearch.trim() && !selectedMechanisms.size) {
      const format = PRACTICE_FORMATS[activeFormat];
      return [{
        key: activeFormat, title: format.title, hint: format.hint, mechanismKey: null, rows: visible,
      }];
    }
    if (catalogSearch.trim() || selectedMechanisms.size > 0) {
      const mechanismKey = selectedMechanisms.size === 1 ? Array.from(selectedMechanisms)[0] : null;
      const mechanism = mechanismKey && CONNECTED_SPEECH_MECHANISMS[mechanismKey];
      const count = focus ? resultCount(t, visible.length, "phrase") : t("library.found", { count: visible.length });
      return [{
        key: "filtered",
        title: mechanism?.title ?? t("library.matches"),
        hint: mechanism?.hint ?? count,
        mechanismKey,
        rows: visible,
      }];
    }

    return mechanismChoices.map(([mechKey, mechDef]) => {
      const rows = sortedForSurface.filter((p) => p.analysis?.mechanisms.includes(mechKey));
      return {
        key: mechKey,
        title: mechDef.title,
        hint: mechDef.hint,
        mechanismKey: mechKey,
        rows,
      };
    }).filter((group) => group.rows.length > 0);
  }, [activeFormat, catalogSearch, focus, selectedMechanisms, sortedForSurface, surface, t, visible]);

  const canGroupByTime = surface === "practice"
    && !practiceSearch.trim()
    && (phraseSort === "added_desc" || phraseSort === "added_asc");

  const timeGroups = useMemo(
    () => canGroupByTime
      ? groupPracticePhrasesByTime(visible, phraseSort)
      : { grouped: false, groups: [] },
    [canGroupByTime, phraseSort, visible],
  );

  const collapsedBuckets = useMemo(
    () => new Set<PracticeTimeBucket>(collapsedByTab[activeTab] ?? []),
    [activeTab, collapsedByTab],
  );

  const {
    landedPhraseId,
    restoredPhraseIds,
    pulseTabId,
    pulseBucketId,
    flyPill,
    deleteGhosts,
    clearPulseTab,
    captureFlipSnapshot,
    findPracticeRowRect,
    launchRowGhost,
    launchFlyToTarget,
    flashLanded,
    flashRestored,
    flashTab,
  } = usePracticeMotion(practiceSectionRef, timeGroups.grouped, [visible, phraseSort, collapsedByTab]);

  function resolveRowInsertIndex(
    bucketItems: readonly Phrase[],
    draggedId: string,
    targetPhraseId: string,
    position: DropPosition,
  ): number {
    const siblings = bucketItems.filter((item) => item.id !== draggedId);
    const targetIndex = siblings.findIndex((item) => item.id === targetPhraseId);
    if (targetIndex === -1) return -1;
    return position === "before" ? targetIndex : targetIndex + 1;
  }

  function handleUndoRemoval(phrase?: Phrase) {
    const restoring = phrase ? pending.filter((item) => item === phrase) : pending;
    if (restoring.length === 0) return;
    captureFlipSnapshot({ restoredIds: new Set(restoring.map((item) => item.id)) });
    expandTimeBuckets(restoring.map((item) => practiceTimeBucket(item)));
    flashRestored(restoring);
    undoRemoval(phrase);
  }

  function scheduleRemoval(phrase: Phrase, swipeX = 0) {
    setError("");
    setNotice("");
    const rect = findPracticeRowRect(phrase.id);
    if (rect) {
      launchRowGhost({ text: phrase.text, sub: phraseDetail(phrase), rect }, swipeX, "delete");
    }
    captureFlipSnapshot({
      duration: 200,
      easing: "cubic-bezier(.4, 0, .2, 1)",
      wasGrouped: timeGroups.grouped,
      skipOnGroupToggle: true,
    });
    queueRemoval(phrase);
  }

  const tourStep = tour && !loading ? currentTourStep({
    tab: reviewOpen ? "review" : activeTab,
    phrase: phrases[0], board: reviewBoard, search: practiceSearch, listened, restored, revealed: tourRevealed,
  }) : null;
  const direction = swipeDirection(tourStep);

  function moveTourWord(origin?: DropOrigin) {
    const phrase = phrases[0];
    if (!phrase || !direction) return;
    const next = tourStep === "mark" ? "learnt" : "learning_now";
    void changeStatus(phrase.id, next, origin ? phrase : undefined, origin);
    if (direction === "left") {
      setRestored(true);
      selectPracticeTab(next);
    }
  }

  const { drag, swipe, handlers, previewRef } = usePracticeDrag(visible, (phrase, action, origin) => {
    if (busyId) return;
    if (tour) {
      if (action.kind === "tab") moveTourWord(origin);
      return;
    }
    if (action.kind === "remove") {
      scheduleRemoval(phrase, origin?.swipeX ?? 0);
    } else if (action.kind === "tab") {
      void changeStatus(phrase.id, action.status, phrase, origin);
    } else if (action.kind === "row") {
      const bucketItems = visible.filter((item) => practiceTimeBucket(item) === action.bucket);
      const insertIndex = resolveRowInsertIndex(bucketItems, phrase.id, action.phraseId, action.position);
      if (insertIndex === -1) return;
      void reorderInTimeBucket(phrase, action.bucket, insertIndex, origin);
    } else {
      const siblingsCount = visible.filter((item) => item.id !== phrase.id && practiceTimeBucket(item) === action.bucket).length;
      const insertIndex = phraseSort === "added_asc" ? siblingsCount : 0;
      void reorderInTimeBucket(phrase, action.bucket, insertIndex, origin);
    }
  }, canGroupByTime, direction);

  const dragShifts = useMemo(() => {
    const shifts = new Map<string, number>();
    const rowTarget = drag?.target;
    if (!drag || rowTarget?.kind !== "row" || rowTarget.bucket !== drag.bucket) return shifts;
    const bucketItems = visible.filter((item) => practiceTimeBucket(item) === drag.bucket);
    const fromIdx = bucketItems.findIndex((item) => item.id === drag.phrase.id);
    if (fromIdx === -1) return shifts;
    const toIdx = resolveRowInsertIndex(bucketItems, drag.phrase.id, rowTarget.phraseId, rowTarget.position);
    if (toIdx === -1) return shifts;
    if (toIdx < fromIdx) {
      for (let i = toIdx; i < fromIdx; i += 1) shifts.set(bucketItems[i].id, drag.rowHeight);
    } else if (toIdx > fromIdx) {
      for (let i = fromIdx + 1; i <= toIdx; i += 1) shifts.set(bucketItems[i].id, -drag.rowHeight);
    }
    return shifts;
  }, [drag, visible]);

  async function reorderInTimeBucket(
    phrase: Phrase,
    bucket: PracticeTimeBucket,
    insertIndex: number,
    origin?: DropOrigin,
  ) {
    const activeSort = phraseSort === "added_asc" ? "added_asc" : "added_desc";
    const bucketItems = visible.filter((item) => practiceTimeBucket(item) === bucket);
    const updates = planPracticeTimeReorder(bucket, bucketItems, phrase.id, insertIndex, activeSort, new Date());
    if (updates.length === 0) return;

    captureFlipSnapshot(origin ? { dropped: { id: phrase.id, origin } } : undefined);
    expandTimeBuckets([bucket]);
    flashLanded(phrase.id, bucket);
    setBusyId(phrase.id);
    setError("");
    if (mode === "guest") {
      persistGuestState(
        updates.reduce(
          (state, item) => setGuestPhraseStatus(state, item.id, phrase.status, item.updated_at),
          guestLibrary,
        ),
      );
      setBusyId(null);
      return;
    }

    const updateById = new Map(updates.map((item) => [item.id, item.updated_at]));
    const previousById = new Map(
      allPhrases
        .filter((item) => updateById.has(item.id))
        .map((item) => [item.id, item]),
    );
    setPhrases((current) => current.map((item) => {
      const nextUpdatedAt = updateById.get(item.id);
      return nextUpdatedAt ? { ...item, updated_at: nextUpdatedAt } : item;
    }));
    try {
      const body = updates.length === 1
        ? { id: updates[0].id, status: phrase.status, updated_at: updates[0].updated_at }
        : { reorders: updates.map((item) => ({ id: item.id, status: phrase.status, updated_at: item.updated_at })) };
      const response = await fetch("/api/phrases", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      const data = await response.json() as PhraseMutationResponse & {
        reorders?: Array<{ id: string; updated_at: string }>;
      };
      if (!response.ok) throw new Error(data.error || "Could not update the phrase status.");
      const confirmed = new Map<string, string>(
        Array.isArray(data.reorders)
          ? data.reorders.map((item) => [item.id, item.updated_at])
          : [[updates[0].id, data.updated_at || updates[0].updated_at]],
      );
      setPhrases((currentPhrases) => currentPhrases.map((item) => {
        const confirmedTime = confirmed.get(item.id);
        return confirmedTime ? { ...item, updated_at: confirmedTime } : item;
      }));
    } catch (reason) {
      setPhrases((current) => current.map((item) => previousById.get(item.id) ?? item));
      setError(reason instanceof Error ? reason.message : "Could not update the phrase status.");
    } finally {
      setBusyId(null);
    }
  }

  async function changeStatus(id: string, status: PhraseStatus, dragged?: Phrase, origin?: DropOrigin) {
    const suggestion = phrases.find(item => item.id === id && item.status === "pick");
    const addingSuggestion = surface === "practice" && status === "to_learn" && suggestion;
    const previousStatus = (dragged ?? phrases.find((item) => item.id === id))?.status;
    if (mode === "guest" && suggestion && status !== "pick") {
      const target = normalizeVocabularyTarget(suggestion.text);
      const active = phrases.filter(item => item.status !== "pick" && normalizeVocabularyTarget(item.text) === target);
      if (findCard(active, suggestion.translation)) {
        setError("practice.duplicate");
        return;
      }
    }
    const movingRect = surface === "practice" && !dragged ? findPracticeRowRect(id) : null;
    setBusyId(id);
    setError("");
    if (surface === "practice" && status !== "pick") {
      captureFlipSnapshot();
      const movingPhrase = dragged ?? phrases.find((item) => item.id === id);
      if (dragged) {
        launchFlyToTarget(dragged.text, `[data-practice-tab="${status}"]`, origin);
        flashTab(status, 150);
      } else if (movingPhrase && movingPhrase.status !== "pick" && movingPhrase.status !== status) {
        if (movingRect) {
          launchRowGhost({ text: movingPhrase.text, sub: phraseDetail(movingPhrase), rect: movingRect }, 0, "move");
        }
        launchFlyToTarget(
          movingPhrase.text,
          `[data-practice-tab="${status}"]`,
          movingRect ? rowFlyOrigin(movingRect) : undefined,
        );
        flashTab(status, 150);
      } else {
        flashTab(status);
      }
    }
    if (mode === "guest") {
      persistGuestState(setGuestPhraseStatus(guestLibrary, id, status));
      if (surface === "library" && status === "to_learn") {
        setRecentlyAdded(id);
      } else if (status === "to_learn" && !dragged) {
        if (addingSuggestion) showSavedPhrase(status);
        setNotice(focus ? "Phrase saved" : "Added to To Learn. Guest progress is saved in this browser.");
      } else if (status === "pick") {
        setRecentlyAdded(null);
        setNotice("Returned to the catalog.");
      }
      setBusyId(null);
      return;
    }
    if (dragged) {
      const moved = { ...dragged, status, updated_at: new Date().toISOString() };
      setPhrases((current) => current.map((phrase) => phrase.id === id ? moved : phrase));
    }
    try {
      const response = await fetch("/api/phrases", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id, status }),
      });
      const data = await response.json() as PhraseMutationResponse;
      if (!response.ok) throw new Error(data.error || "Could not update the phrase status.");
      const resolvedStatus = data.status || status;
      setPhrases((currentPhrases) => currentPhrases.map((phrase) => phrase.id === id
        ? {
            ...phrase,
            status: resolvedStatus,
            translation: data.translation ?? phrase.translation,
            updated_at: data.updated_at || new Date().toISOString(),
          }
        : phrase));
      if (
        surface === "practice"
        && (previousStatus === "learning_now" || previousStatus === "learnt" || resolvedStatus === "learning_now" || resolvedStatus === "learnt")
      ) {
        void loadReviewBoard();
      }
      if (surface === "library" && status === "to_learn") {
        setRecentlyAdded(id);
      } else if (status === "to_learn" && !dragged) {
        if (addingSuggestion) showSavedPhrase(status);
        setNotice(focus ? "Phrase saved" : "Added to To Learn.");
      } else if (status === "pick") {
        setRecentlyAdded(null);
        setNotice("Returned to the catalog.");
      }
    } catch (reason) {
      if (dragged) {
        setPhrases((current) => current.map((phrase) => phrase.id === id ? dragged : phrase));
        clearPulseTab();
      }
      setError(reason instanceof Error ? reason.message : "Could not update the phrase status.");
    } finally {
      setBusyId(null);
    }
  }

  /** Review saves its own moves. This keeps the other tabs and their counts in step. */
  function applyReviewChange(id: string, changes: Partial<Pick<Phrase, "status" | "translation" | "updated_at">>) {
    setPhrases((current) => current.map((phrase) => phrase.id === id ? { ...phrase, ...changes } : phrase));
    if (changes.status && changes.status !== "pick") flashTab(changes.status);
  }

  async function undoAdded() {
    if (!recentlyAdded) return;
    await changeStatus(recentlyAdded, "pick");
  }

  async function removePhrase(phrase: Phrase, swiped = false) {
    const removingRect = surface === "practice" && !swiped ? findPracticeRowRect(phrase.id) : null;
    if (!swiped) {
      setBusyId(phrase.id);
      setError("");
    }
    if (mode === "guest") {
      if (surface === "practice" && !swiped) {
        if (removingRect) {
          launchRowGhost({ text: phrase.text, sub: phraseDetail(phrase), rect: removingRect }, 0, "delete");
        }
        captureFlipSnapshot({ duration: 220, easing: "cubic-bezier(.22, 1, .36, 1)" });
      }
      persistGuestState(removeGuestPhrase(guestLibrary, phrase.id));
      setNotice(focus ? "Phrase removed" : "Phrase removed from the guest library.");
      if (!swiped) setBusyId(null);
      return;
    }
    try {
      const response = await fetch(`/api/phrases?id=${encodeURIComponent(phrase.id)}`, { method: "DELETE", keepalive: swiped });
      const data = await response.json() as PhraseMutationResponse;
      if (!response.ok) throw new Error(data.error || "Could not remove the phrase.");
      if (surface === "practice" && !swiped) {
        if (removingRect) {
          launchRowGhost({ text: phrase.text, sub: phraseDetail(phrase), rect: removingRect }, 0, "delete");
        }
        captureFlipSnapshot({ duration: 220, easing: "cubic-bezier(.22, 1, .36, 1)" });
      }
      if (focus && !swiped) setNotice("Phrase removed");
      setPhrases((currentPhrases) => phrase.sourceType !== "custom"
        ? currentPhrases.map((currentPhrase) => currentPhrase.id === phrase.id
          ? { ...currentPhrase, status: "pick", updated_at: new Date().toISOString() }
          : currentPhrase)
        : currentPhrases.filter((currentPhrase) => currentPhrase.id !== phrase.id));
      if (surface === "practice") void loadReviewBoard();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not remove the phrase.");
    } finally {
      if (!swiped) setBusyId(null);
    }
  }

  function showSavedPhrase(nextStatus: PhraseStatus) {
    setCustomText("");
    setPracticeSearch("");
    selectPracticeTab(nextStatus);
    window.scrollTo(0, 0);
    if (focus) {
      setPracticeSources(new Set(["catalog", "custom"]));
      setSelectedMechanisms(new Set());
    }
  }

  async function addCustom(event: FormEvent) {
    event.preventDefault();
    const text = (customText || practiceSearch).normalize("NFC").trim().replace(/\s+/gu, " ");
    if (!text || (focus && (busyId || loading))) return;
    const target = normalizeVocabularyTarget(text);
    const saved = phrases.find(item => item.status !== "pick" && normalizeVocabularyTarget(item.text) === target);
    if (saved) {
      setEditor({ phrase: saved, adding: true });
      return;
    }
    await saveCustom({ text, translation: "" });
  }

  async function saveCustom({ text, translation }: PhraseEdit) {
    const target = normalizeVocabularyTarget(text);
    const justRemoved = pending.find(phrase => normalizeVocabularyTarget(phrase.text) === target
      && (!translation || translationMatch(translation, phrase.translation) === "saved"));
    if (justRemoved) {
      handleUndoRemoval(justRemoved);
      showSavedPhrase(justRemoved.status);
      return;
    }
    setBusyId("new");
    setError("");
    setNotice("");
    try {
      if (mode === "guest") {
        const existing = guestPhraseForSave(phrases, text, translation);
        if (existing) {
          const nextStatus = existing.status === "pick" ? "to_learn" : existing.status;
          const fill = translation && !existing.translation;
          if (fill) {
            persistGuestState(editGuestPhrase(guestLibrary, existing, { text: existing.text, translation }));
          } else if (existing.status === "pick") {
            persistGuestState(setGuestPhraseStatus(guestLibrary, existing.id, nextStatus));
          }
          showSavedPhrase(nextStatus);
          setNotice(existing.status === "pick" || fill ? "practice.saved" : "practice.alreadySaved");
        } else {
          const result = addGuestPhrase(guestLibrary, tour ? tourEntry(text, t) : { text, translation });
          if (result.phrase) {
            persistGuestState(result.state);
            showSavedPhrase(result.phrase.status);
            setNotice(focus || translation ? "practice.saved" : "practice.guestSaved");
          }
        }
        return;
      }
      const response = await fetch("/api/phrases", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ text, translation: translation || undefined }),
      });
      const data = await response.json() as PhraseMutationResponse;
      if (!response.ok) throw new Error(data.error || "Could not add the phrase.");
      const nextStatus = data.status || "to_learn";
      showSavedPhrase(nextStatus);
      const previous = allPhrases.find(phrase => phrase.id === data.id);
      if (data.created === false && data.id) {
        const filled = previous && !previous.translation && data.translation;
        if (filled) setNotice("practice.saved");
        else if (data.translationPending) setNotice("practice.duplicatePending");
        else setNotice(focus ? "practice.alreadySaved" : "practice.duplicate");
        if (!previous && viewer) {
          // A plugin or another tab may have saved this card since Practice loaded.
          await loadAccount(viewer);
          return;
        }
      } else if (focus) {
        setNotice(data.translationPending ? "practice.pending" : "practice.saved");
      } else {
        setNotice(data.translationPending ? "practice.savedPending" : "practice.savedTranslation");
      }
      if (previous) {
        setPhrases((currentPhrases) => currentPhrases.map((phrase) => phrase.id === data.id
          ? {
              ...phrase,
              status: nextStatus,
              translation: data.translation ?? phrase.translation,
              context: data.context ?? phrase.context,
              updated_at: data.updated_at || phrase.updated_at,
            }
          : phrase));
        return;
      }
      const nextPhrase: Phrase = {
        id: data.id || `custom-${Date.now()}`,
        text,
        pattern: text,
        ipa: "",
        translation: data.translation || "",
        context: data.context || "",
        source_type: "custom",
        sourceType: "custom",
        catalog_order: null,
        status: nextStatus,
        created_at: data.created_at || new Date().toISOString(),
        updated_at: data.updated_at || new Date().toISOString(),
        analysis: null,
      };
      setPhrases(current => current.some(phrase => phrase.id === nextPhrase.id) ? current : [...current, nextPhrase]);
    } catch (reason) {
      if (translation) throw new Error("practice.saveError");
      setError(reason instanceof Error ? reason.message : "Could not add the phrase.");
    } finally {
      setBusyId(null);
    }
  }

  async function saveEdit(phrase: Phrase, edit: PhraseEdit) {
    const current = phrases.find((item) => item.id === phrase.id);
    if (!current || current.text !== phrase.text || current.translation !== phrase.translation
        || current.status !== phrase.status || current.updated_at !== phrase.updated_at) {
      throw new Error("phrase.editConflict");
    }
    const renamed = edit.text !== phrase.text;
    const personalCopy = renamed && phrase.sourceType !== "custom";
    const target = normalizeVocabularyTarget(edit.text);
    const key = translationKey(edit.translation);
    if (phrases.some(item => item.id !== phrase.id && item.status !== "pick"
        && normalizeVocabularyTarget(item.text) === target && translationKey(item.translation) === key)) {
      throw new Error("practice.duplicate");
    }

    const edited: Phrase = { ...phrase, ...edit };
    if (renamed) {
      edited.sourceType = edited.source_type = "custom";
      edited.analysis = null;
      edited.pattern = edit.text;
      edited.ipa = "";
      edited.catalog_order = null;
    }
    if (mode === "guest") {
      persistGuestState(editGuestPhrase(guestLibrary, phrase, edit));
    } else {
      const response = await fetch("/api/phrases", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          id: phrase.id, ...edit, previous: { text: phrase.text, translation: phrase.translation },
        }),
      }).catch(() => null);
      if (!response?.ok) {
        throw new Error(response?.status === 409 || response?.status === 404 ? "phrase.editConflict" : "phrase.editError");
      }
      const data = await response.json().catch(() => null) as PhraseMutationResponse | null;
      if (typeof data?.id !== "string" || !data.id) throw new Error("phrase.editError");
      edited.id = data.id;
      if (typeof data.context === "string") edited.context = data.context;
      setPhrases((items) => items.flatMap((item): Phrase[] => {
        if (item.id !== phrase.id) return [item];
        return personalCopy ? [{ ...item, status: "pick", translation: "" }, edited] : [edited];
      }));
      if (surface === "practice" && personalCopy) void loadReviewBoard();
    }
    if (personalCopy) {
      if (!practiceSources.has("custom")) setPracticeSources(new Set(["custom", "catalog"]));
      setSelectedMechanisms(new Set());
    }
    if (practiceSearch.trim() && !filterPracticePhrases([edited], practiceSearch).length) setPracticeSearch("");
    setNotice("practice.saved");
  }

  function openPhrase(phrase: Phrase) {
    speech.stop();
    if (tour) {
      setListened(true);
      history.replaceState(history.state, "", "#" + new URLSearchParams({ resume: phrase.text }));
      window.location.assign(listenHref(phrase.text) + "&from=practice&tour=1");
      return;
    }
    // /trainer is a static public HTML application outside the Next.js router
    window.location.assign(buildTrainerHref(phrase.id, phrase.text, surface === "practice"));
  }

  function toggleMechanism(mech: ConnectedSpeechMechanism) {
    setSelectedMechanisms((prev) => {
      const next = new Set(prev);
      if (next.has(mech)) next.delete(mech);
      else next.add(mech);
      return next;
    });
  }

  function togglePracticeSource(src: PracticeSource) {
    setPracticeSources((prev) => {
      const next = new Set(prev);
      if (next.has(src)) {
        if (next.size > 1) next.delete(src);
      } else {
        next.add(src);
      }
      return next;
    });
  }

  function closeFilters() {
    setMobileFilterOpen(false);
    setOpenHelpKey(null);
  }

  function resetFilters() {
    if (surface === "library") {
      if (!focus) setActiveFormat("atom");
      setCatalogSearch("");
      setSelectedMechanisms(new Set());
    } else {
      setPracticeSources(new Set(["catalog", "custom"]));
      setSelectedMechanisms(new Set());
      setPracticeSearch("");
      setCustomText("");
    }
    setOpenHelpKey(null);
  }

  useEffect(() => {
    if (!notice) return;
    const timer = window.setTimeout(() => setNotice(""), focus ? 3000 : 7000);
    return () => window.clearTimeout(timer);
  }, [focus, notice]);

  const sortOptions = surface === "library" ? catalogSortOptions : practiceSortOptions;
  const activeFiltersCount = surface === "library"
    ? (1 + selectedMechanisms.size)
    : (selectedMechanisms.size + (practiceSources.size < 2 ? 1 : 0));

  const getMechanismExample = useCallback((mech: ConnectedSpeechMechanism) => {
    const card = catalogCards.find((c) => c.analysis.mechanisms.includes(mech))
      || phrases.find((p) => p.analysis?.mechanisms.includes(mech));
    return card ? `${card.text} → ${card.analysis?.ipa || ""}` : "";
  }, [catalogCards, phrases]);

  const filterPanelProps = (variant: "sidebar" | "sheet") => ({
    surface,
    variant,
    formatInToolbar: focus && surface === "library",
    activeFormat,
    formatCounts,
    onFormatChange: setActiveFormat,
    practiceSources,
    practiceSourceCounts,
    onToggleSource: togglePracticeSource,
    selectedMechanisms,
    mechanismCounts,
    allMechanismsCount: formatCounts[activeFormat] || 0,
    onToggleMechanism: toggleMechanism,
    onClearMechanisms: () => setSelectedMechanisms(new Set()),
    openHelpKey,
    onHelpChange: setOpenHelpKey,
    mechanismExample: getMechanismExample,
    onReset: focus ? () => {
      setSelectedMechanisms(new Set());
      if (surface === "practice") setPracticeSources(new Set(["catalog", "custom"]));
      setPhraseSort(defaultSort);
      setOpenHelpKey(null);
    } : resetFilters,
  });

  const renderRow = (phrase: Phrase) => (
    <PhraseRow
      busy={focus && surface === "practice" ? Boolean(busyId) : busyId === phrase.id}
      dragging={drag?.phrase.id === phrase.id}
      dragShiftY={dragShifts.get(phrase.id)}
      dropPosition={drag?.target?.kind === "row" && drag.target.phraseId === phrase.id ? drag.target.position : undefined}
      landed={landedPhraseId === phrase.id}
      restored={restoredPhraseIds.has(phrase.id)}
      swipe={swipe?.phrase.id === phrase.id ? swipe : undefined}
      focus={focus}
      key={phrase.id}
      moving={false}
      onChangeStatus={changeStatus}
      onEdit={phrase => setEditor({ phrase })}
      onOpen={openPhrase}
      onSpeak={speech.toggle}
      speaking={speech.speakingId === phrase.id}
      onOpenMenu={(id) => setOpenMenuPhraseId(openMenuPhraseId === id ? null : id)}
      onRemove={surface === "practice" ? scheduleRemoval : removePhrase}
      phrase={phrase}
      surface={focus && phrase.status === "pick" ? "library" : surface}
    />
  );

  const practiceFiltered = surface === "practice" && activeFiltersCount > 0;
  const filterButton = focus ? (
    <FocusFilterButton
      filtered={practiceFiltered || selectedMechanisms.size > 0 || (surface === "library" && phraseSort !== defaultSort)}
      includeSort={surface === "library"}
      onClick={() => setMobileFilterOpen(true)}
    />
  ) : (
    <MobileFilterButton activeCount={activeFiltersCount} onClick={() => setMobileFilterOpen(true)} />
  );
  const practiceSortButton = focus && surface === "practice" ? (
    <FocusSortButton
      onClick={() => {
        captureFlipSnapshot();
        setPhraseSort((current) => current === "added_asc" ? "added_desc" : "added_asc");
      }}
      reversed={phraseSort === "added_asc"}
    />
  ) : undefined;
  const anyPhrases = phrases.some((phrase) => phrase.status !== "pick" || phrase.sourceType === "custom");
  const dragDetail = drag ? phraseDetail(drag.phrase) : "";

  return (
    <>
      <SiteNavigation
        active={surface}
        focus={focus}
        account={mode === "guest" || !viewer ? (
          <GuestSignInLink returnTo={returnTo} />
        ) : (
          <SignedInSiteAccount />
        )}
      />

      <main className={focus ? "library-shell library-focus" : "library-shell"} data-surface={surface}>
        {!focus && (
          <header className="library-header sr-only">
            <div>
              <p className="eyebrow">Unmumble</p>
              <h1>{t("library.tagline")}</h1>
            </div>
          </header>
        )}

        <div className="workspace-notices">
          {error && <Notice tone="danger">{t(error)}</Notice>}
          {speech.failed && <Notice className="phrase-speech-error" tone="warning">{t("phrase.speechError")}</Notice>}
          {pending.length > 0 && (
            <Notice
              className="practice-undo"
              tone="success"
              action={
                <button
                  type="button"
                  onClick={() => handleUndoRemoval()}
                  onPointerUp={event => {
                    // A tap immediately after a swipe can end without a synthesized click.
                    if (event.pointerType !== "touch" || !event.isPrimary) return;
                    const hit = document.elementFromPoint(event.clientX, event.clientY);
                    if (event.currentTarget.contains(hit)) handleUndoRemoval();
                  }}
                >
                  {t("library.undo")}
                </button>
              }
            >
              {pending.length === 1 ? t("practice.removed") : t("vocabulary.removedMany", { count: pending.length })}
              <span aria-hidden="true" key={pending.length} style={{ animationDuration: `${UNDO_MS}ms` }} />
            </Notice>
          )}
          {notice && surface !== "library" && (
            <Notice
              action={recentlyAdded ? <Button onClick={undoAdded} size="sm" variant="ghost">{t("library.undo")}</Button> : undefined}
              tone="success"
            >
              {t(notice)}
            </Notice>
          )}
        </div>

        <div className="workspace-layout">
          {!focus && (
            <aside aria-label={t("library.filters")} className="workspace-sidebar desktop-only">
              <FilterPanel {...filterPanelProps("sidebar")} />
            </aside>
          )}

          <section
            className="workspace-main"
            data-dragging={drag ? true : undefined}
            ref={practiceSectionRef}
            {...(surface === "practice" && (!tour || direction) ? handlers : {})}
          >
            {!focus && (
              <div className="workspace-top-heading">
                <h2>{surface === "library" ? t("library.catalog") : t("library.practice")}</h2>
                <span className="workspace-top-heading__meta">
                  {surface === "library"
                    ? `${resultCount(t, visible.length, "card")} · ${t(PRACTICE_FORMATS[activeFormat].title).toLowerCase()} · ${t("library.openHint")}`
                    : `${resultCount(t, visible.length, "phrase")} · ${t("practice.inProgress", { count: counts.learning_now || 0 })}`}
                </span>
              </div>
            )}

            {surface === "library" && (
              <>
                <LibraryToolbar
                  focus={focus ? {
                    counts: formatCounts,
                    onFormatChange: (format) => {
                      setActiveFormat(format);
                      setOpenHelpKey(null);
                      window.scrollTo(0, 0);
                    },
                  } : undefined}
                  filterButton={filterButton}
                  format={activeFormat}
                  onClearAll={resetFilters}
                  onSearchChange={setCatalogSearch}
                  onSortChange={setPhraseSort}
                  onToggleMechanism={toggleMechanism}
                  search={catalogSearch}
                  selectedMechanisms={selectedMechanisms}
                  sort={phraseSort}
                  sortOptions={sortOptions}
                />

                <div className="catalog-groups">
                  {loading ? (
                    <ListSkeleton label={t("library.loading")} rows={5} />
                  ) : libraryGroups.length === 0 ? (
                    <EmptyState
                      action={<Button onClick={resetFilters} variant="soft">{t("library.reset")}</Button>}
                      description={t("library.adjust")}
                      title={focus ? t("library.noPhrases") : t("library.noCards")}
                    />
                  ) : (
                    libraryGroups.map((group) => (
                      <CatalogGroup
                        count={group.rows.length}
                        help={group.mechanismKey ? (
                          <MechanismHelp
                            example={getMechanismExample(group.mechanismKey)}
                            helpKey={`group:${group.key}`}
                            label={t(group.title)}
                            mechanism={group.mechanismKey}
                            onOpenChange={setOpenHelpKey}
                            openKey={openHelpKey}
                          />
                        ) : null}
                        helpOpen={openHelpKey === `group:${group.key}`}
                        hint={t(group.hint)}
                        key={group.key}
                        title={t(group.title)}
                      >
                        {group.rows.map(renderRow)}
                      </CatalogGroup>
                    ))
                  )}
                </div>
              </>
            )}

            {surface === "practice" && (
              <>
                <PracticeForm
                  busy={focus ? loading || Boolean(busyId) : busyId === "new"}
                  focus={focus}
                  filterButton={reviewOpen ? null : filterButton}
                  onChange={setPracticeSearch}
                  onSortChange={setPhraseSort}
                  onSubmit={addCustom}
                  sort={phraseSort}
                  sortButton={reviewOpen ? undefined : practiceSortButton}
                  sortOptions={sortOptions}
                  value={practiceSearch}
                />

                <PracticeTabs
                  active={tabResolved ? (reviewOpen ? "review" : activeTab) : null}
                  bucketDropBar={drag && canGroupByTime ? {
                    originBucket: drag.bucket,
                    dropTarget: drag.target?.kind === "bucket" ? drag.target.bucket : undefined,
                    reverse: phraseSort === "added_asc",
                  } : undefined}
                  counts={counts}
                  dropTarget={drag?.target?.kind === "tab" ? drag.target.status : undefined}
                  focus={focus}
                  onChange={selectPracticeTab}
                  pulseId={pulseTabId}
                  reviewCount={reviewBoard && !reviewBoard.exampleIds && (!tour || anyPhrases) ? reviewBoard.dueToday.length : null}
                />
                <div
                  aria-hidden="true"
                  className="practice-drag-card"
                  data-active={drag ? true : undefined}
                  data-compact={drag && drag.zone !== "list" ? drag.zone : undefined}
                  data-ready={drag?.target?.kind === "tab" || drag?.target?.kind === "bucket" ? true : undefined}
                  ref={previewRef}
                >
                  <span className="practice-drag-card__play">
                    <PlayIcon size={14} />
                  </span>
                  <div className="practice-drag-card__body">
                    <span className="practice-drag-preview" lang="en">
                      {drag?.phrase.text}
                    </span>
                    {dragDetail && (
                      <span className="practice-drag-card__sub">
                        {dragDetail}
                      </span>
                    )}
                  </div>
                </div>
                {flyPill && (
                  <span
                    aria-hidden="true"
                    className="practice-fly-pill"
                    key={flyPill.key}
                    lang="en"
                    style={{
                      "--fly-from-x": `${flyPill.fromX}px`,
                      "--fly-from-y": `${flyPill.fromY}px`,
                      "--fly-to-x": `${flyPill.toX}px`,
                      "--fly-to-y": `${flyPill.toY}px`,
                    } as CSSProperties}
                  >
                    {flyPill.text}
                  </span>
                )}
                {deleteGhosts.map((ghost) => (
                  <div
                    aria-hidden="true"
                    className="practice-delete-ghost"
                    data-kind={ghost.kind && ghost.kind !== "delete" ? ghost.kind : undefined}
                    data-swiped={ghost.fromX !== 0 ? true : undefined}
                    key={ghost.key}
                    style={{
                      top: `${ghost.top}px`,
                      left: `${ghost.left}px`,
                      width: `${ghost.width}px`,
                      minHeight: `${ghost.height}px`,
                      "--delete-from-x": `${ghost.fromX}px`,
                    } as CSSProperties}
                  >
                    <span className="practice-delete-ghost__play">
                      <PlayIcon size={14} />
                    </span>
                    <div className="practice-delete-ghost__body">
                      <span className="practice-delete-ghost__text" lang="en">{ghost.text}</span>
                      {ghost.sub && <span className="practice-delete-ghost__sub">{ghost.sub}</span>}
                    </div>
                  </div>
                ))}

                {reviewOpen ? (
                  <RepeatPanel
                    key={tour ? reviewBoard?.dueToday[0]?.practice.practiceCount ?? 0 : undefined}
                    onReveal={tour ? () => setTourRevealed(true) : undefined}
                    board={shownReviewBoard}
                    error={reviewError ? t(reviewError) : ""}
                    loading={reviewLoading || loading || (mode === "guest" && !reviewError)}
                    onBoardChange={tour ? onTourBoardChange : handleReviewBoardChange}
                    onBoardPatch={patchReviewBoard}
                    onDepartGhost={launchRowGhost}
                    onPhraseChange={applyReviewChange}
                    onPrepareOpen={speech.stop}
                    onRetry={reloadReview}
                    onSpeak={speech.toggle}
                    request={mode === "guest" ? requestGuestReview : undefined}
                    returnTo={returnTo}
                    searchQuery={practiceSearch}
                    speakingId={speech.speakingId}
                  />
                ) : (
                  <>
                {focus && practiceFiltered && (
                  <div className="filter-chips">
                    {practiceSources.size < 2 && (
                      <ChipButton
                        active
                        aria-label={t("library.removeSource")}
                        onClick={() => setPracticeSources(new Set(["catalog", "custom"]))}
                      >
                        {practiceSources.has("custom") ? t("library.yourPhrases") : t("library.fromCatalog")}
                        <CloseIcon size={12} />
                      </ChipButton>
                    )}
                    {mechanismChips(t, selectedMechanisms, toggleMechanism)}
                  </div>
                )}

                {loading ? (
                  <ListSkeleton label={t("library.loadingPhrases")} rows={4} />
                ) : tour && !visible.length ? null : focus && !visible.length ? (
                  <PracticeEmpty
                    active={activeTab}
                    counts={counts}
                    filtered={practiceFiltered}
                    onReset={resetFilters}
                    onTabChange={selectPracticeTab}
                    phrases={phrases}
                    renderRow={renderRow}
                    search={practiceSearch}
                  />
                ) : visible.length === 0 ? (
                  <EmptyState
                    action={!anyPhrases ? (
                      <ButtonLink href="/library" variant="primary">{t("library.browse")}</ButtonLink>
                    ) : undefined}
                    description={activeTab === "learning_now"
                      ? t("library.startHint")
                      : activeTab === "to_learn"
                      ? t("library.saveHint")
                      : t("library.completedHint")}
                    title={t("library.empty")}
                  />
                ) : (
                  <PracticePhraseGrid
                    collapsedBuckets={collapsedBuckets}
                    dragOriginBucket={drag && canGroupByTime ? drag.bucket : undefined}
                    dropTargetBucket={drag?.target?.kind === "bucket" ? drag.target.bucket : undefined}
                    groups={timeGroups.grouped
                      ? timeGroups.groups.map((group) => ({ id: group.id, label: t(group.labelKey), items: group.items }))
                      : undefined}
                    items={visible}
                    onToggleBucket={toggleTimeBucket}
                    pulseBucketId={pulseBucketId}
                    renderItem={renderRow}
                  />
                )}
                  </>
                )}
              </>
            )}

            {mode === "guest" && !focus && (
              <aside className="guest-card mobile-only">
                <span>{t("library.guest")}</span>
                <GuestSignInLink abbreviate={false} returnTo={returnTo} />
              </aside>
            )}
          </section>
        </div>

        <BottomSheet
          footer={(
            <Button block onClick={closeFilters} size="lg" variant="primary">
              {showResults(t, visible.length, surface === "library" && !focus)}
            </Button>
          )}
          label={t("library.filters")}
          onClose={closeFilters}
          open={mobileFilterOpen}
        >
          <FilterPanel {...filterPanelProps("sheet")} />
          {(surface === "library" || !focus) && (
            <Field htmlFor="filter-sheet-sort" label={t("library.sort")}>
              <SelectInput
                id="filter-sheet-sort"
                onChange={(event) => setPhraseSort(event.target.value as PhraseSort)}
                value={phraseSort}
              >
                {sortOptions.map((option) => (
                  <option key={option.value} value={option.value}>{t(option.label)}</option>
                ))}
              </SelectInput>
            </Field>
          )}
        </BottomSheet>

        {tourStep && (
          <PracticeTour
            step={tourStep}
            reviewVersion={reviewOpen ? reviewBoard?.evaluatedAt : undefined}
            onNext={() => setListened(true)}
            onSwipe={() => moveTourWord()}
            onRepeat={() => reviewBoard && void nextTourReview(reviewBoard)}
            round={reviewBoard?.dueToday[0]?.practice.practiceCount ?? 0}
            onExample={() => {
              setPracticeSearch(TOUR_EXAMPLE);
              document.getElementById("practice-search-input")?.focus();
            }}
          />
        )}
        <PhraseOptionsSheet
          busy={busyId === openMenuPhraseId}
          focus={focus}
          onChangeStatus={changeStatus}
          onClose={() => setOpenMenuPhraseId(null)}
          onEdit={phrase => setEditor({ phrase })}
          onRemove={surface === "practice" ? scheduleRemoval : removePhrase}
          phrase={openMenuPhraseId ? phrases.find((phrase) => phrase.id === openMenuPhraseId) ?? null : null}
        />
        {editor && (
          <PhraseEditor
            phrase={editor.phrase}
            adding={editor.adding}
            onClose={() => setEditor(null)}
            onSave={editor.adding ? saveCustom : edit => saveEdit(editor.phrase, edit)}
          />
        )}
      </main>
    </>
  );
}
