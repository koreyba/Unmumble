"use client";

import "../styles/workspace.css";
import "../styles/library-focus.css";
import "../styles/repeat.css";
import { FilterPanel } from "./workspace/filter-panel";
import { GuestPractice } from "./workspace/guest-practice";
import { LibraryView } from "./workspace/library-view";
import type { Phrase, PhraseStatus, Surface } from "./workspace/model";
import { PhraseEditor } from "./workspace/phrase-editor";
import { LibraryRemovalSheet, PhraseOptionsSheet } from "./workspace/phrase-options-sheet";
import { PhraseRow } from "./workspace/phrase-row";
import { useWorkspaceEntry } from "./workspace/practice-onboarding";
import { resultCount } from "./workspace/practice-selectors";
import { currentTourStep, PracticeTour, swipeDirection } from "./workspace/practice-tour";
import { PracticeView } from "./workspace/practice-view";
import { useCardMoves } from "./workspace/use-card-moves";
import { useLibraryToggle } from "./workspace/use-library-toggle";
import { usePhraseEditor } from "./workspace/use-phrase-editor";
import { usePracticeMotion } from "./workspace/use-practice-motion";
import { useReviewBoard } from "./workspace/use-review-board";
import { useTourReview } from "./workspace/use-tour-review";
import { useWorkspaceData } from "./workspace/use-workspace-data";
import { useWorkspaceFilters } from "./workspace/use-workspace-filters";
import { useWorkspaceGestures } from "./workspace/use-workspace-gestures";
import { useWorkspacePlayback } from "./workspace/use-workspace-playback";
import { useWorkspacePreferences } from "./workspace/use-workspace-preferences";
import { useWorkspaceRemoval, removalActions } from "./workspace/use-workspace-removal";
import { WorkspaceFilterSheet } from "./workspace/workspace-filters";
import { WorkspaceNotices } from "./workspace/workspace-notices";
import { WorkspaceReview } from "./workspace/workspace-review";
import { GuestSignInLink } from "@/app/components/default-account-widget";
import { useTranslate } from "@/app/components/interface-language";
import { SignedInSiteAccount } from "@/app/components/signed-in-site-account";
import { SiteNavigation } from "@/app/components/site-navigation";
import { PRACTICE_FORMATS } from "@/lib/catalog/connected-speech-catalog";
import type { AccountSessionUser } from "@/lib/client-session";
import { Button, Notice } from "./ui";
import { useCallback, useEffect, useRef, useState } from "react";

type WorkspaceProps = { surface: Surface; focus?: boolean; tour?: boolean };

export function PhraseWorkspace({ surface, focus, tour: replay = false }: WorkspaceProps) {
  const { entry, exitTour } = useWorkspaceEntry(surface === "practice", replay);
  const t = useTranslate();
  const [unavailable, setUnavailable] = useState<string>();
  const userId = entry?.user?.id;
  const onAccountChange = useCallback(() => setUnavailable(userId), [userId]);
  if (userId && unavailable === userId) {
    return (
      <Notice tone="danger" action={<Button onClick={() => window.location.reload()}>{t("repeat.retry")}</Button>}>
        {t("repeat.accountChanged")}
      </Notice>
    );
  }
  const content = <WorkspaceContent key={entry?.tour ? "tour" : entry?.user?.id ?? "list"} surface={surface} focus={entry?.tour || focus}
    onAccountChange={onAccountChange} sessionUser={entry?.user} tour={entry?.tour} onExitTour={exitTour} tourSaveFailed={entry?.saveFailed} />;
  if (surface === "practice") return content;
  // Personal workspace data must remount for the learner. The public
  // Library header can stay interactive throughout session discovery.
  return <>
    <SiteNavigation active={surface} focus={focus} account={
      entry?.user ? <SignedInSiteAccount /> : <GuestSignInLink returnTo="/library" />
    } />
    {content}
  </>;
}

function WorkspaceContent({ surface, focus = false, tour = false, sessionUser, onExitTour, tourSaveFailed, onAccountChange }: WorkspaceProps & {
  sessionUser?: AccountSessionUser | null;
  onAccountChange: () => void;
  onExitTour: (saved: boolean) => void;
  tourSaveFailed?: boolean;
}) {
  const t = useTranslate();
  const preferences = useWorkspacePreferences(surface, tour);
  const { activeTab, reviewOpen, selectTab, restorePractice, phraseSort, collapsedByTab, expandTimeBuckets } = preferences;
  const review = useReviewBoard(sessionUser?.id, onAccountChange, reviewOpen);
  const { reviewBoard, loadReviewBoard, setReviewBoard } = review;
  const data = useWorkspaceData({ surface, tour, sessionUser, loadReviewBoard, restorePractice, selectTab, onAccountChange });
  const { allPhrases, catalogCards, pendingSaveItem, viewer, loading, returnTo, busyId, error, noticeText, setNotice } = data;
  const demo = useTourReview(tour, allPhrases, review);
  const { tourRevealed, loadTourReview } = demo;
  const [restored, setRestored] = useState(false);
  const [openMenuPhraseId, setOpenMenuPhraseId] = useState<string | null>(null);
  const practiceSectionRef = useRef<HTMLElement | null>(null);

  function selectPracticeTab(nextTab: PhraseStatus | "review") {
    selectTab(nextTab);
    if (nextTab !== "review") return;
    setNotice("");
    if (tour) void loadTourReview();
    else if (viewer && !loading) void loadReviewBoard("open");
  }

  const removal = useWorkspaceRemoval(surface, focus, data, loadReviewBoard, review.evaluatedAt);
  const { phrases, pending } = removal;
  const menuPhrase = openMenuPhraseId ? phrases.find(phrase => phrase.id === openMenuPhraseId) : undefined;
  const closeMenu = () => setOpenMenuPhraseId(null);
  const notice = tour || pending.length ? "" : noticeText;

  const filters = useWorkspaceFilters({ surface, focus, preferences, phrases, catalogCards });
  const {
    activeFormat, filterPanelProps, practiceSearch, setPracticeSearch,
    lists: { counts, visible, canGroupByTime, timeGroups },
  } = filters;
  const list = surface === "practice" ? (reviewOpen ? "review" : activeTab) : activeFormat;
  const { speech, openPhrase } = useWorkspacePlayback(list, surface, tour, viewer);
  const motion = usePracticeMotion(practiceSectionRef, timeGroups.grouped, [visible, phraseSort, collapsedByTab]);
  const { landedPhraseId, restoredPhraseIds, launchRowGhost } = motion;
  const moves = useCardMoves({
    surface, focus, data, phrases, visible, motion, phraseSort, expandTimeBuckets, loadReviewBoard,
  });
  const { changeStatus, applyReviewChange } = moves;
  const library = useLibraryToggle(data);
  const { handleUndoRemoval, scheduleRemoval, removeNow } = removalActions(
    removal, motion, data, timeGroups.grouped, expandTimeBuckets,
  );

  const editing = usePhraseEditor({
    data, filters, tour, phrases, pending, selectPracticeTab, handleUndoRemoval, loadReviewBoard,
  });
  const { editor, setEditor, addCustom, saveCustom, saveEdit } = editing;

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

  const gestures = useWorkspaceGestures({
    tour, direction, data, visible, canGroupByTime, phraseSort, motion, moves,
    scheduleRemoval, selectPracticeTab, setRestored, setReviewBoard,
  });
  const { drag, swipe, handlers, dragShifts } = gestures;

  useEffect(() => {
    if (!notice) return;
    const timer = window.setTimeout(() => setNotice(""), focus ? 3000 : 7000);
    return () => window.clearTimeout(timer);
  }, [focus, notice, setNotice]);

  const cardActions = {
    focus,
    onChangeStatus: surface === "library" ? library.changeStatus : changeStatus,
    onEdit: (phrase: Phrase) => setEditor({ phrase }),
    onRemove: surface === "practice" ? scheduleRemoval : removeNow,
  };
  const renderRow = (phrase: Phrase) => (
    <PhraseRow
      busy={surface === "library" ? library.pending.includes(phrase.id) : focus ? Boolean(busyId) : busyId === phrase.id}
      dragging={drag?.phrase.id === phrase.id}
      dragShiftY={dragShifts.get(phrase.id)}
      dropPosition={drag?.target?.kind === "row" && drag.target.phraseId === phrase.id ? drag.target.position : undefined}
      landed={landedPhraseId === phrase.id}
      restored={restoredPhraseIds.has(phrase.id)}
      swipe={swipe?.phrase.id === phrase.id ? swipe : undefined}
      {...cardActions}
      key={phrase.id}
      moving={false}
      onOpen={openPhrase}
      onSpeak={speech.toggle}
      speaking={speech.speakingId === phrase.id}
      onOpenMenu={(id) => setOpenMenuPhraseId(openMenuPhraseId === id ? null : id)}
      phrase={phrase}
      surface={surface}
    />
  );

  if (surface === "practice" && !viewer && !tour) {
    return (
      <GuestPractice
        loading={loading} pendingSaveItem={pendingSaveItem} returnTo={returnTo} preferences={preferences}
        speech={speech} counts={counts} selectPracticeTab={selectPracticeTab}
      />
    );
  }

  return (
    <>
      {surface === "practice" && <SiteNavigation
        active={surface}
        practiceTab={preferences.practiceTab}
        focus={focus}
        account={!viewer ? (
          <GuestSignInLink returnTo={returnTo} />
        ) : (
          <SignedInSiteAccount />
        )}
      />}

      <main className={focus ? "library-shell library-focus" : "library-shell"} data-surface={surface}>
        {!focus && (
          <header className="library-header sr-only">
            <div>
              <p className="eyebrow">Unmumble</p>
              <h1>{t("library.tagline")}</h1>
            </div>
          </header>
        )}

        <WorkspaceNotices
          tourSaveFailed={tourSaveFailed} error={error} speechFailed={speech.failed}
          pending={pending} handleUndoRemoval={handleUndoRemoval} notice={notice}
          libraryChange={library.previous} undoLibraryChange={library.undo}
        />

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
              <LibraryView filters={filters} preferences={preferences} loading={loading} renderRow={renderRow} />
            )}
            {surface === "practice" && (
              <PracticeView
                filters={filters} preferences={preferences} gestures={gestures} motion={motion}
                tour={tour} loading={loading} busyId={busyId} addCustom={addCustom}
                selectPracticeTab={selectPracticeTab} renderRow={renderRow} reviewCount={review.reviewCount}
              >
                <WorkspaceReview
                  review={review} demo={demo} speech={speech} tour={tour} sessionUser={sessionUser}
                  viewer={viewer} loading={loading} practiceSearch={practiceSearch}
                  launchRowGhost={launchRowGhost} applyReviewChange={applyReviewChange}
                />
              </PracticeView>
            )}
          </section>
        </div>

        <WorkspaceFilterSheet filters={filters} preferences={preferences} />

        {!editor && renderTour(setPracticeSearch)}
        {menuPhrase && (surface === "library" ? (
          <LibraryRemovalSheet
            phrase={menuPhrase}
            onClose={closeMenu}
            onConfirm={() => {
              closeMenu();
              void library.changeStatus(menuPhrase.id, "pick");
            }}
          />
        ) : (
          <PhraseOptionsSheet {...cardActions} busy={busyId === menuPhrase.id} onClose={closeMenu} phrase={menuPhrase} />
        ))}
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
