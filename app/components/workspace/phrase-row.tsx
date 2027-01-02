import { clientLanguage } from "@/lib/learning-language";
import { useState, type CSSProperties } from "react";
import { type Translate, useTranslate } from "@/app/components/interface-language";
import {
  CONNECTED_SPEECH_MECHANISMS,
  PRACTICE_FORMATS,
} from "@/lib/catalog/connected-speech-catalog";
import { TrashIcon } from "@/app/components/ai-chat-icons";
import { Button, ChevronRightIcon, IconButton, MoreIcon, PlayButton, PlusIcon, SoftCheckIcon, cx } from "@/app/components/ui";
import { phraseTranslationOrIpa, TOUR_WORD_ID, type Phrase, type PhraseStatus, type Surface } from "./model";
import { PhraseContext } from "./phrase-context";
import { PhraseSpeakButton } from "./phrase-speak-button";
import type { DropPosition, Swipe } from "./use-practice-drag";

type PatternPart = { text: string; linked: boolean };

/** Splits "[connected] sounds" style patterns into plain text and linked sound blocks, in one linear pass. */
function splitPattern(pattern: string): PatternPart[] {
  const parts: PatternPart[] = [];
  let index = 0;
  while (index < pattern.length) {
    const open = pattern.indexOf("[", index);
    const close = open === -1 ? -1 : pattern.indexOf("]", open + 1);
    if (close === -1) {
      parts.push({ text: pattern.slice(index), linked: false });
      break;
    }
    if (open > index) parts.push({ text: pattern.slice(index, open), linked: false });
    // "[]" carries no sound; keep it as plain text and carry on after it.
    const empty = close === open + 1;
    parts.push(empty ? { text: "[]", linked: false } : { text: pattern.slice(open + 1, close), linked: true });
    index = close + 1;
  }
  return parts;
}

function renderPattern(pattern: string) {
  return splitPattern(pattern).map((part, index) =>
    part.linked
      ? <span className="sound-block" key={`${part.text}-${index}`}>{part.text}</span>
      : <span key={`${part.text}-${index}`}>{part.text}</span>
  );
}

function PracticeAction({ onClick, highlighted }: Readonly<{ onClick: () => void; highlighted: boolean }>) {
  const t = useTranslate();
  return (
    <PlayButton
      className="phrase-row__play"
      data-tour="phrase-play"
      label={t("phrase.open")}
      onClick={onClick}
      highlighted={highlighted}
    />
  );
}

function practiceSubtitle(t: Translate, phrase: Phrase, isLearningNow: boolean) {
  if (phrase.sourceType === "custom") {
    return phrase.translation ? `${t("practice.yours")} · ${phrase.translation}` : t("practice.yours");
  }
  if (phrase.sourceType === "legacy") {
    return phrase.translation ? `${t("practice.savedPhrase")} · ${phrase.translation}` : t("practice.savedPhrase");
  }
  if (phrase.analysis) {
    const mechanisms = phrase.analysis.mechanisms
      .map((mechanism) => t(CONNECTED_SPEECH_MECHANISMS[mechanism]?.title.split("&")[0].trim()))
      .filter(Boolean)
      .join(", ");
    const format = t(PRACTICE_FORMATS[phrase.analysis.kind]?.title || "practice.phrase");
    return [format, mechanisms, isLearningNow && t("practice.opened")].filter(Boolean).join(" · ");
  }
  return t("practice.yours");
}

function screenReaderKind(t: Translate, phrase: Phrase, surface: Surface) {
  if (surface === "practice") {
    if (phrase.sourceType === "custom") return t("practice.yours");
    if (phrase.sourceType === "legacy") return t("practice.savedPhrase");
    return phrase.analysis ? t(PRACTICE_FORMATS[phrase.analysis.kind]?.title || "practice.phrase") : t("practice.phrase");
  }
  return phrase.analysis
    ? `${t(PRACTICE_FORMATS[phrase.analysis.kind]?.title || "practice.phrase")} · #${phrase.analysis.rank}`
    : t("practice.phrase");
}

type PhraseRowProps = {
  phrase: Phrase;
  surface: Surface;
  focus?: boolean;
  busy: boolean;
  moving: boolean;
  landed?: boolean;
  restored?: boolean;
  dragging?: boolean;
  dragShiftY?: number;
  dropPosition?: DropPosition;
  swipe?: Swipe;
  onOpen: (phrase: Phrase) => void;
  onSpeak?: (phrase: Phrase) => void;
  speaking: boolean;
  onEdit: (phrase: Phrase) => void;
  onChangeStatus: (id: string, status: PhraseStatus) => void;
  onRemove: (phrase: Phrase) => void;
  onOpenMenu: (id: string) => void;
};

const forwardAction: Partial<Record<PhraseStatus, { label: string; next: PhraseStatus }>> = {
  to_learn: { label: "phrase.startLearning", next: "learning_now" },
  learning_now: { label: "phrase.markLearned", next: "learnt" },
  learnt: { label: "phrase.again", next: "learning_now" },
};

function rankLabel(phrase: Phrase) {
  if (phrase.analysis?.rank) return String(phrase.analysis.rank).padStart(2, "0");
  return phrase.sourceType === "custom" ? "—" : "01";
}

function LibraryActions({
  phrase,
  busy,
  onChangeStatus,
  onOpenMenu,
}: Readonly<Pick<PhraseRowProps, "phrase" | "busy" | "onChangeStatus" | "onOpenMenu">>) {
  const t = useTranslate();
  const [previewRemoval, setPreviewRemoval] = useState(false);
  const added = phrase.status !== "pick";
  const confirmRemoval = phrase.status === "learning_now" || phrase.status === "learnt";
  const label = t(added ? "phrase.removePractice" : "phrase.add");
  return (
    <Button
      collapse
      className={cx("phrase-row__toggle", added && "phrase-row__added")}
      title={label}
      aria-disabled={busy || undefined}
      aria-haspopup={confirmRemoval ? "dialog" : undefined}
      data-removing={added && previewRemoval ? true : undefined}
      icon={
        <span className="phrase-row__toggle-icon" aria-hidden="true">
          <PlusIcon size={18} />
          {previewRemoval ? <TrashIcon /> : <SoftCheckIcon size={18} />}
        </span>
      }
      // Show the check after adding until the pointer comes back to the button.
      onPointerEnter={event => setPreviewRemoval(added && event.pointerType === "mouse")}
      onPointerLeave={() => setPreviewRemoval(false)}
      onFocus={event => setPreviewRemoval(added && event.currentTarget.matches(":focus-visible"))}
      onBlur={() => setPreviewRemoval(false)}
      onClick={() => {
        if (busy) return;
        setPreviewRemoval(false);
        if (confirmRemoval) onOpenMenu(phrase.id);
        else onChangeStatus(phrase.id, added ? "pick" : "to_learn");
      }}
      size="sm"
    >
      {label}
    </Button>
  );
}

function PracticeActions({
  focus,
  phrase,
  busy,
  onChangeStatus,
  onRemove,
  onOpenMenu,
}: Readonly<Pick<PhraseRowProps, "focus" | "phrase" | "busy" | "onChangeStatus" | "onRemove" | "onOpenMenu">>) {
  const t = useTranslate();
  const forward = forwardAction[phrase.status];
  return (
    <>
      {forward && !focus && (
        <Button
          className="desktop-only"
          disabled={busy}
          onClick={() => onChangeStatus(phrase.id, forward.next)}
          size="sm"
          variant="soft"
        >
          {t(forward.label)}
        </Button>
      )}
      {!focus && phrase.status !== "pick" && (
        <Button
          className="desktop-only"
          disabled={busy}
          onClick={() => onRemove(phrase)}
          quietDanger
          size="sm"
        >
          {t("videos.remove")}
        </Button>
      )}
      {phrase.status !== "pick" && (
        <IconButton
          aria-haspopup="dialog"
          data-tour="phrase-options"
          className={focus ? undefined : "mobile-only"}
          disabled={busy}
          label={t("phrase.options")}
          onClick={() => onOpenMenu(phrase.id)}
          size="sm"
          variant="ghost"
        >
          <MoreIcon size={18} />
        </IconButton>
      )}
    </>
  );
}

/** One phrase in the catalog (Library) or in a learning queue (Practice). */
export function PhraseRow({ phrase, focus, surface, busy, moving, landed, restored, dragging, dragShiftY, dropPosition, swipe, onOpen, onSpeak, speaking, onEdit, onChangeStatus, onRemove, onOpenMenu }: Readonly<PhraseRowProps>) {
  const t = useTranslate();
  const isLibrary = surface === "library";
  const isLearningNow = phrase.status === "learning_now";
  const practice = focus && !isLibrary;
  const detail = practice ? phraseTranslationOrIpa(phrase) : "";
  const context = practice ? phrase.context?.trim() : "";
  const showContext = context && context !== detail && context.toLowerCase() !== phrase.text.toLowerCase();
  const text = phrase.analysis ? renderPattern(phrase.analysis.pattern) : phrase.text;

  return (
    <article
      data-drop-position={dropPosition}
      data-practice-id={!isLibrary && !busy ? phrase.id : undefined}
      data-tour={phrase.id === TOUR_WORD_ID ? "practice-word" : undefined}
      data-swipe={swipe?.direction}
      style={dragShiftY ? ({ "--drag-shift-y": `${dragShiftY}px` } as CSSProperties) : undefined}
      className={cx(
        "phrase-row",
        isLibrary ? "phrase-row--catalog" : "phrase-row--practice",
        isLearningNow && "is-highlighted",
        moving && "is-moving-out",
        landed && "is-just-landed",
        restored && "is-just-restored",
        dragging && "is-dragging",
      )}
    >
      {swipe && (
        <span aria-hidden="true" className="phrase-row__swipe" data-action={swipe.action} data-ready={swipe.ready}>
          {swipe.action === "remove" ? <TrashIcon /> : <ChevronRightIcon />}
          <span>{t(swipe.label)}</span>
        </span>
      )}
      {isLibrary ? <span className="phrase-row__rank">{rankLabel(phrase)}</span> : (
        <span aria-hidden="true" className="phrase-row__grip" title={t("phrase.drag")}>
          <svg width="16" height="20" viewBox="0 0 16 20" fill="currentColor">
            <circle cx="5" cy="4" r="1.6" /><circle cx="11" cy="4" r="1.6" />
            <circle cx="5" cy="10" r="1.6" /><circle cx="11" cy="10" r="1.6" />
            <circle cx="5" cy="16" r="1.6" /><circle cx="11" cy="16" r="1.6" />
          </svg>
        </span>
      )}

      <div className="phrase-row__main">
        <span className="sr-only">{screenReaderKind(t, phrase, surface)}</span>
        <div className={showContext ? "phrase-row__heading" : "contents"}>
          <div className="phrase-row__term">
            {isLibrary ? <span className="phrase-row__text phrase-arc-text" lang={clientLanguage()}>{text}</span> : (
              <button
                aria-haspopup="dialog"
                className="phrase-row__text phrase-arc-text"
                disabled={busy}
                onClick={() => onEdit(phrase)}
                title={t("phrase.edit")}
                type="button"
              >
                <span lang={clientLanguage()}>{text}</span>
                <svg aria-hidden="true" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinejoin="round">
                  <path d="M4 16 16.5 3.5a2.83 2.83 0 0 1 4 4L8 20l-5 1zM14 6l4 4" />
                </svg>
              </button>
            )}
            {onSpeak && (
              <PhraseSpeakButton
                onClick={() => onSpeak(phrase)}
                speaking={speaking}
                text={phrase.text}
              />
            )}
          </div>
          {detail && <span className="phrase-row__ipa">{detail}</span>}
        </div>
        <PracticeAction highlighted={isLearningNow} onClick={() => onOpen(phrase)} />
        {!isLibrary && !focus && <span className="phrase-row__sub">{practiceSubtitle(t, phrase, isLearningNow)}</span>}
        {surface === "practice" && !focus && phrase.context && <span className="sr-only">{phrase.context}</span>}
        {showContext && <PhraseContext context={context} text={phrase.text} />}
      </div>

      {isLibrary && <span className="phrase-row__ipa">{phrase.analysis?.ipa}</span>}

      <div className="phrase-row__actions">
        {isLibrary
          ? <LibraryActions busy={busy} onChangeStatus={onChangeStatus} onOpenMenu={onOpenMenu} phrase={phrase} />
          : <PracticeActions busy={busy} focus={focus} onChangeStatus={onChangeStatus} onOpenMenu={onOpenMenu} onRemove={onRemove} phrase={phrase} />}
      </div>
    </article>
  );
}
