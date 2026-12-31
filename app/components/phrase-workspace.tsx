"use client";

import "../styles/workspace.css";
import "../styles/library-focus.css";
import "../styles/repeat.css";
import { LockedFeature } from "@/app/components/subscription-panel";
import { type Translate, useTranslate } from "@/app/components/interface-language";
import { type CSSProperties, FormEvent, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { GuestSignInLink } from "@/app/components/default-account-widget";
import { PracticePhraseGrid } from "@/app/components/practice-phrase-grid";
import { SignedInSiteAccount } from "@/app/components/signed-in-site-account";
import { SiteNavigation } from "@/app/components/site-navigation";
import {
  BottomSheet,
  Button,
  ButtonLink,
  ChipButton,
  CloseIcon,
  EmptyState,
  Field,
  ListSkeleton,
  Notice,
  PlayIcon,
  SelectInput,
} from "@/app/components/ui";
import { CatalogGroup } from "@/app/components/workspace/catalog-group";
import {
  FilterPanel,
  FocusFilterButton,
  FocusSortButton,
  MechanismHelp,
  MobileFilterButton,
  mechanismChips,
} from "@/app/components/workspace/filter-panel";
import { LibraryToolbar } from "@/app/components/workspace/library-toolbar";
import {
  buildTrainerHref,
  catalogSortOptions,
  phraseDetail,
  practiceSortOptions,
  practiceTabs,
  TOUR_WORD_ID,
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
import { currentTourStep, PracticeTour, swipeDirection, tourEntry } from "@/app/components/workspace/practice-tour";
import { useWorkspaceEntry } from "@/app/components/workspace/practice-onboarding";
import { practiceReorder } from "./workspace/reorder";
import { PracticeTabs } from "@/app/components/workspace/practice-tabs";
import { RepeatPanel } from "@/app/components/workspace/repeat-panel";
import { GuestPreview } from "@/app/components/guest-preview";
import { requestPhraseSave, saveReturnTo } from "@/lib/pending-save";
import { getBrowserTimeZone } from "@/app/components/workspace/practice-memory-client";
import { type DropOrigin, type DropPosition, usePracticeDrag } from "@/app/components/workspace/use-practice-drag";
import { rowFlyOrigin, usePracticeMotion } from "@/app/components/workspace/use-practice-motion";
import { UNDO_MS, useSwipeRemoval } from "@/app/components/workspace/use-swipe-removal";
import {
  PRACTICE_FORMATS,
  type ConnectedSpeechMechanism,
  type PracticeFormat,
} from "@/lib/catalog/connected-speech-catalog";
import type { AccountSessionUser } from "@/lib/client-session";
import { filterPracticePhrases } from "@/lib/practice-list";
import { planPracticeTimeReorder, practiceTimeBucket, type PracticeTimeBucket } from "@/lib/practice-time-groups";
import { normalizeVocabularyTarget } from "@/lib/vocabulary/contracts";
import { translationKey, translationMatch } from "@/lib/vocabulary/card-match";
import { resultCount } from "./workspace/practice-selectors";
import { usePracticeLists } from "./workspace/use-practice-lists";
import { useWorkspaceData } from "./workspace/use-workspace-data";
import { useReviewBoard } from "./workspace/use-review-board";
import { useTourReview } from "./workspace/use-tour-review";
import { useWorkspacePreferences } from "./workspace/use-workspace-preferences";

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
function showResults(t: Translate, count: number, cards: boolean) {
  if (cards) return t(count === 1 ? "library.showCard" : "library.showCards", { count });
  return t(count === 1 ? "library.showPhrase" : "library.showPhrases", { count });
}

type WorkspaceProps = { surface: "library" | "practice"; focus?: boolean; tour?: boolean };

export function PhraseWorkspace({ surface, focus, tour: replay = false }: WorkspaceProps) {
  const { entry, exitTour } = useWorkspaceEntry(surface === "practice", replay);
  return <WorkspaceContent key={entry?.tour ? "tour" : "list"} surface={surface} focus={entry?.tour || focus}
    sessionUser={entry?.user} tour={entry?.tour} onExitTour={exitTour} tourSaveFailed={entry?.saveFailed} />;
}

function WorkspaceContent({ surface, focus = false, tour = false, sessionUser, onExitTour, tourSaveFailed }: WorkspaceProps & {
  sessionUser?: AccountSessionUser | null;
  onExitTour: (saved: boolean) => void;
  tourSaveFailed?: boolean;
}) {
  const t = useTranslate();
  const preferences = useWorkspacePreferences(surface, tour);
  const {
    activeTab, reviewOpen, selectTab, tabResolved, restorePractice, defaultSort, phraseSort, setPhraseSort,
    collapsedByTab, collapsedBuckets, toggleTimeBucket, expandTimeBuckets,
  } = preferences;
  const review = useReviewBoard();
  const {
    reviewBoard, reviewError, reviewLoading, handleReviewBoardChange, loadReviewBoard,
    patchReviewBoard, requestReview, setReviewBoard,
  } = review;
  const data = useWorkspaceData({ surface, tour, sessionUser, loadReviewBoard, restorePractice, selectTab });
  const {
    allPhrases, setPhrases, catalogCards, pendingSaveItem, viewer, loading, loadAccount, returnTo,
    busyId, setBusyId, error, setError, noticeText, setNotice,
  } = data;
  const demo = useTourReview(tour, allPhrases, review);
  const { tourRevealed, setTourRevealed, loadTourReview, onTourBoardChange, requestTourReview } = demo;
  const [restored, setRestored] = useState(false);
  const [customText, setCustomText] = useState("");
  const [activeFormat, setActiveFormat] = useState<PracticeFormat>("atom");
  const [selectedMechanisms, setSelectedMechanisms] = useState<Set<ConnectedSpeechMechanism>>(new Set());
  const [openHelpKey, setOpenHelpKey] = useState<string | null>(null);
  const [practiceSources, setPracticeSources] = useState<Set<PracticeSource>>(new Set(["catalog", "custom"]));
  const [catalogSearch, setCatalogSearch] = useState("");
  const [practiceSearch, setPracticeSearch] = useState("");
  const [recentlyAdded, setRecentlyAdded] = useState<string | null>(null);
  const [mobileFilterOpen, setMobileFilterOpen] = useState(false);
  const [openMenuPhraseId, setOpenMenuPhraseId] = useState<string | null>(null);
  const [editor, setEditor] = useState<{ phrase: Phrase; adding?: boolean } | null>(null);
  const practiceSectionRef = useRef<HTMLElement | null>(null);

  function selectPracticeTab(nextTab: PhraseStatus | "review") {
    selectTab(nextTab);
    if (nextTab !== "review") return;
    setNotice("");
    if (tour) void loadTourReview();
    else if (viewer) void loadReviewBoard();
  }

  const speech = usePhraseSpeech(surface === "practice" ? (reviewOpen ? "review" : activeTab) : activeFormat, reportListen);

  async function reportListen(phraseId: string) {
    if (tour || !viewer?.id || viewer.id.startsWith("demo:")) return;
    try {
      await fetch("/api/progress/playback", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ accountId: viewer.id, timeZone: getBrowserTimeZone() ?? "UTC", phraseId }),
        keepalive: true,
      });
    } catch { /* Pronunciation still works offline. */ }
  }

  const { phrases, pending, queueRemoval, undoRemoval } = useSwipeRemoval(allPhrases, async batch => {
    await Promise.all(batch.map(phrase => removePhrase(phrase, true)));
  });
  const notice = tour || pending.length ? "" : noticeText;

  const lists = usePracticeLists({
    phrases, focus, practiceSearch, activeFormat, activeTab, catalogSearch, phraseSort, practiceSources, selectedMechanisms, surface,
  });
  const { counts, formatCounts, mechanismCounts, practiceSourceCounts, visible, libraryGroups, canGroupByTime, timeGroups } = lists;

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
    phrase: phrases[0], board: reviewBoard, search: practiceSearch, restored, revealed: tourRevealed,
    menuOpen: Boolean(openMenuPhraseId), editing: Boolean(editor),
  }) : null;
  const direction = swipeDirection(tourStep);
  const renderTour = (onExample: (value: string) => void) => tourStep && sessionUser && (
    <PracticeTour
      accountId={sessionUser.id}
      onExit={onExitTour}
      step={tourStep}
      reviewVersion={reviewOpen ? reviewBoard?.evaluatedAt : undefined}
      word={phrases[0]?.text}
      onExample={onExample}
      round={reviewBoard?.dueToday[0]?.practice.practiceCount ?? 0}
    />
  );

  const { drag, swipe, handlers, previewRef } = usePracticeDrag(visible, (phrase, action, origin) => {
    if (busyId) return;
    if (tour) {
      if (!direction || phrase.id !== TOUR_WORD_ID || action.kind !== "tab" || origin?.swipeX === undefined) return;
      launchFlyToTarget(phrase.text, `[data-practice-tab="${action.status}"]`, origin);
      flashTab(action.status, 150);
      setPhrases(items => items.map(item => item.id === phrase.id ? { ...item, status: action.status } : item));
      setReviewBoard(null);
      if (direction === "left") {
        setRestored(true);
        selectPracticeTab(action.status);
      }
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
    const move = practiceReorder(allPhrases, updates);
    setPhrases(move.apply);
    try {
      const confirm = await move.save(() => { if (viewer) void loadAccount(viewer); });
      setPhrases(confirm);
    } catch (reason) {
      setPhrases(move.rollback);
      setError(reason instanceof Error ? reason.message : "Could not update the phrase status.");
    } finally {
      setBusyId(null);
    }
  }

  async function changeStatus(id: string, status: PhraseStatus, dragged?: Phrase, origin?: DropOrigin) {
    if (!viewer) {
      const phrase = phrases.find(item => item.id === id);
      if (surface === "library" && phrase && status === "to_learn") requestPhraseSave(phrase.text);
      return;
    }
    const previousStatus = (dragged ?? phrases.find((item) => item.id === id))?.status;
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
    try {
      const { text, translation, context, status, updated_at } = phrase;
      const response = await fetch(`/api/phrases?id=${encodeURIComponent(phrase.id)}`, {
        method: "DELETE",
        keepalive: swiped,
        ...(swiped && {
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ previous: { text, translation, context, status, updated_at } }),
        }),
      });
      if (swiped && response.status === 409 && viewer) void loadAccount(viewer);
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
    if (tour) {
      setPhrases([tourEntry(text)]);
      showSavedPhrase("to_learn");
      return;
    }
    if (!viewer) return;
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
    if (tour) {
      setPhrases([edited]);
      return;
    }
    if (renamed) {
      edited.sourceType = edited.source_type = "custom";
      edited.analysis = null;
      edited.pattern = edit.text;
      edited.ipa = "";
      edited.catalog_order = null;
    }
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
    if (personalCopy) {
      if (!practiceSources.has("custom")) setPracticeSources(new Set(["custom", "catalog"]));
      setSelectedMechanisms(new Set());
    }
    if (practiceSearch.trim() && !filterPracticePhrases([edited], practiceSearch).length) setPracticeSearch("");
    setNotice("practice.saved");
  }

  function openPhrase(phrase: Phrase) {
    speech.stop();
    if (tour) return;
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
  }, [focus, notice, setNotice]);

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
      surface={surface}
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
  const anyPhrases = practiceTabs.some(({ id }) => counts[id] > 0);
  const showPracticeTools = !reviewOpen && (!focus || anyPhrases || practiceFiltered);
  const dragDetail = drag ? phraseDetail(drag.phrase) : "";

  if (surface === "practice" && !viewer && !tour) {
    const tab = reviewOpen ? "review" : activeTab;
    return (
      <>
        <SiteNavigation active="practice" focus account={
          <GuestSignInLink returnTo={pendingSaveItem ? saveReturnTo(pendingSaveItem) : returnTo} />
        } />
        <main className="library-shell library-focus" data-surface="practice">
          <div className="library-toolbar preview-toolbar">
            <h1>{t("library.practice")}</h1>
            {!loading && <span className="preview-label">{t("preview.label")}</span>}
          </div>
          <PracticeTabs active={tabResolved ? tab : null} counts={counts} focus onChange={selectPracticeTab} pulseId={null} />
          {speech.failed && <Notice className="phrase-speech-error" tone="warning">{t("phrase.speechError")}</Notice>}
          {loading
            ? <ListSkeleton label={t("auth.checking")} rows={3} />
            : <GuestPreview tab={tab === "pick" ? "learning_now" : tab} speech={speech} pending={pendingSaveItem} />}
        </main>
      </>
    );
  }

  return (
    <>
      <SiteNavigation
        active={surface}
        focus={focus}
        account={!viewer ? (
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
          {tourSaveFailed && <Notice tone="warning">{t("tour.saveFailed")}</Notice>}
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
                  filterButton={showPracticeTools ? filterButton : null}
                  onChange={setPracticeSearch}
                  onSortChange={setPhraseSort}
                  onSubmit={addCustom}
                  sort={phraseSort}
                  sortButton={showPracticeTools ? practiceSortButton : undefined}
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
                  reviewCount={reviewBoard?.dueToday.length}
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

                {reviewOpen && reviewError === "billing.studyLocked" && (
                  <LockedFeature visible={sessionUser?.subscriptionsVisible} message="billing.studyLocked" />
                )}
                {reviewOpen && reviewError !== "billing.studyLocked" && (
                  <RepeatPanel
                    key={tour ? reviewBoard?.dueToday[0]?.practice.practiceCount ?? 0 : undefined}
                    onReveal={tour ? () => setTourRevealed(true) : undefined}
                    request={tour ? requestTourReview : requestReview}
                    showProgress={!tour && Boolean(viewer)}
                    board={reviewBoard}
                    error={reviewError ? t(reviewError) : ""}
                    loading={reviewLoading || loading}
                    onBoardChange={tour ? onTourBoardChange : handleReviewBoardChange}
                    onBoardPatch={patchReviewBoard}
                    onDepartGhost={launchRowGhost}
                    onPhraseChange={applyReviewChange}
                    onPrepareOpen={speech.stop}
                    onRetry={tour ? loadTourReview : loadReviewBoard}
                    onSpeak={speech.toggle}
                    searchQuery={practiceSearch}
                    speakingId={speech.speakingId}
                  />
                )}
                {!reviewOpen && (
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
                    filtered={practiceFiltered}
                    hasPhrases={anyPhrases}
                    hasToLearn={counts.to_learn > 0}
                    onReset={resetFilters}
                    onTabChange={selectPracticeTab}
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

        {!editor && renderTour(setPracticeSearch)}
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
            renderTranslationGuide={tour ? renderTour : undefined}
            adding={editor.adding}
            onClose={() => setEditor(null)}
            onSave={editor.adding ? saveCustom : edit => saveEdit(editor.phrase, edit)}
          />
        )}
      </main>
    </>
  );
}
