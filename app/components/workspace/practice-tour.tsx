import "../../styles/practice-tour.css";
import { useLayoutEffect, useRef } from "react";
import { useTranslate } from "@/app/components/interface-language";
import { REVIEW_EXAMPLES } from "@/lib/review-examples";
import type { ReviewBoard } from "@/lib/vocabulary/review-board";
import { TOUR_WORD_ID, type Phrase, type PhraseStatus } from "./model";
import { findBoardItem } from "./repeat-format";
import { useTourResult } from "./practice-onboarding";

const sampleWord = "figure out";
const exampleFor = (text: string) => REVIEW_EXAMPLES.find(item => item.text === text.toLowerCase());

export function tourEntry(text: string): Phrase {
  const now = new Date().toISOString();
  return {
    id: TOUR_WORD_ID, text, translation: "", context: exampleFor(text)?.context ?? "",
    status: "to_learn", sourceType: "custom", source_type: "custom", pattern: text, ipa: "",
    analysis: null, catalog_order: null, created_at: now, updated_at: now,
  };
}

// Keep these data-tour names on the controls when changing layout or styling.
const tourTarget = (name: string) => `[data-tour="${name}"]`;
const row = tourTarget("practice-word");
const learning = tourTarget("tab-learning_now");
const reveal = tourTarget("review-reveal");
const steps = {
  type: [1, tourTarget("practice-search"), "tour.add", "tour.type"],
  save: [1, tourTarget("practice-search"), "practice.toLearn", "tour.save"],
  options: [2, row + " " + tourTarget("phrase-options"), "tour.translate", "tour.options"],
  edit: [2, tourTarget("phrase-edit"), "tour.translate", "tour.edit"],
  translate: [2, tourTarget("phrase-translation"), "tour.translate", "tour.meaning"],
  move: [3, row, "practice.learning", "tour.move"],
  learning: [3, learning, "practice.learning", "tour.openLearning"],
  review: [4, tourTarget("tab-review"), "practice.review", "tour.review"],
  schedule: [4, tourTarget("review-add"), "repeat.addToReview", "tour.schedule"],
  recall: [4, reveal, "tour.recall", "tour.recallHint"],
  rate: [4, tourTarget("review-answer"), "tour.rate", "tour.rateHint"],
  back: [5, learning, "tour.scheduled", "tour.back"],
  mark: [5, row, "practice.learned", "tour.mark"],
  learned: [6, tourTarget("tab-learnt"), "practice.learned", "tour.openLearned"],
  restore: [6, row, "tour.restore", "tour.left"],
  done: [6, row, "tour.done", "tour.summary"],
} as const;

export type TourStep = keyof typeof steps;

export function currentTourStep({ tab, phrase, board, search, restored, revealed, menuOpen, editing }: {
  tab: PhraseStatus | "review";
  phrase?: Phrase;
  board: ReviewBoard | null;
  search: string;
  restored: boolean;
  revealed: boolean;
  menuOpen: boolean;
  editing: boolean;
}): TourStep {
  if (!phrase) return search.trim() ? "save" : "type";
  if (editing) return "translate";
  if (menuOpen) return "edit";
  if (!phrase.translation) return "options";
  if (restored) return "done";
  if (phrase.status === "to_learn") return "move";
  if (phrase.status === "learnt") return tab === "learnt" ? "restore" : "learned";
  if (tab === "review") {
    const due = board?.dueToday[0];
    if (!due) return "schedule";
    if (revealed) return "rate";
    // Enrollment is event one. After two ratings, let the learner keep reviewing or move on.
    return due.practice.practiceCount >= 3 ? "back" : "recall";
  }
  if (findBoardItem(board, phrase.id)) return "mark";
  return tab === "learning_now" ? "review" : "learning";
}

export function swipeDirection(step: TourStep | null) {
  if (step === "move" || step === "mark") return "right";
  if (step === "restore") return "left";
}

const clamp = (x: number, min: number, max: number) => Math.max(min, Math.min(x, max));

function highlight(ring: SVGRectElement, area: DOMRect) {
  ring.setAttribute("x", String(area.left - 4));
  ring.setAttribute("y", String(area.top - 4));
  ring.setAttribute("width", String(area.width + 8));
  ring.setAttribute("height", String(area.height + 8));
}

export function PracticeTour({ step, word, onExample, round, reviewVersion, accountId, onExit }: Readonly<{
  accountId: string;
  onExit: (saved: boolean) => void;
  step: TourStep;
  word?: string;
  onExample: (word: string) => void;
  round: number;
  reviewVersion?: string;
}>) {
  const t = useTranslate();
  const [stage, selector, title, copy] = steps[step];
  const index = step === "rate" && round >= 3 ? steps.back[0] : stage;
  const tipRef = useRef<HTMLElement>(null);
  const ringRef = useRef<SVGRectElement>(null);
  const extraRef = useRef<SVGRectElement>(null);
  const direction = swipeDirection(step);
  const complete = step === "done";
  const leave = useTourResult(accountId, complete, onExit);
  const example = step === "translate" && word ? exampleFor(word) : undefined;
  const suggestion = example ? t(example.translation) : step === "type" ? sampleWord : null;
  const instruction = t(example ? "tour.example" : copy, {
    edit: t("phrase.edit"), save: t("phrase.save"), reveal: t("repeat.showTranslation"),
  });

  useLayoutEffect(() => {
    const target = document.querySelector<HTMLElement>(selector);
    const tip = tipRef.current;
    const ring = ringRef.current;
    if (!tip || !ring) return;
    if (!target) {
      // Keep Skip available while Review loads, even if the request fails.
      tip.dataset.side = "pending";
      return;
    }

    const secondary = step === "translate" ? document.querySelector<HTMLElement>(tourTarget("phrase-save"))
      : step === "back" ? document.querySelector<HTMLElement>(reveal) : null;
    const field = target.querySelector<HTMLElement>(tourTarget("practice-input"));
    const add = target.querySelector<HTMLElement>(tourTarget("practice-add"));
    const controls = step === "rate" ? [...target.querySelectorAll<HTMLElement>(tourTarget("review-rating"))]
      : direction || step === "done" ? [] : [field ?? target];
    if (add) controls.push(add);
    if (secondary) controls.push(secondary);

    const viewport = window.visualViewport;
    const sheet = target.closest<HTMLElement>(tourTarget("editor-sheet"));
    const position = () => {
      const top = viewport?.offsetTop ?? 0;
      const height = viewport?.height ?? window.innerHeight;
      const bottom = top + height;
      tip.toggleAttribute("data-compact", height <= 620 || step === "back");
      tip.toggleAttribute("data-keyboard", height < 400 && Boolean(field || step === "translate"));
      if (sheet && step === "translate") {
        // Keep the field and Save above the virtual keyboard.
        sheet.style.top = top + "px";
        sheet.style.bottom = Math.max(0, window.innerHeight - bottom) + "px";
        sheet.style.maxHeight = height - 24 + "px";
      }
      const area = target.getBoundingClientRect();
      highlight(ring, area);
      const other = secondary?.getBoundingClientRect();
      if (other && extraRef.current) highlight(extraRef.current, other);

      // On narrow layouts put the hint below the card so the word and both choices stay visible.
      const belowCard = step === "back" && other && other.left < tip.offsetWidth + 32 &&
        bottom - other.bottom >= tip.offsetHeight + 28;
      const anchor = belowCard ? other : add?.getBoundingClientRect() ?? area;
      const center = anchor.left + anchor.width / 2;
      const right = step === "back" && other && other.left >= tip.offsetWidth + 32 ? other.left - 16 : window.innerWidth - 12;
      const left = clamp(center - tip.offsetWidth / 2, 12, right - tip.offsetWidth);
      const above = step === "translate" || (!belowCard && bottom - area.bottom < tip.offsetHeight + 32 && area.top - top > bottom - area.bottom);
      const y = above ? area.top - tip.offsetHeight - 20 : (belowCard ? other.bottom : area.bottom) + 20;
      tip.dataset.side = above ? "top" : "bottom";
      tip.style.left = left + "px";
      tip.style.top = clamp(y, top + 8, bottom - tip.offsetHeight - 8) + "px";
      tip.style.setProperty("--pointer", clamp(center - left, 22, tip.offsetWidth - 22) + "px");
    };

    const rect = target.getBoundingClientRect();
    if (rect.left < 0 || rect.right > window.innerWidth || rect.top < 0 || rect.bottom > window.innerHeight - 65) {
      target.scrollIntoView({ block: "center", inline: "nearest", behavior: "instant" });
    }
    for (const control of controls) control.setAttribute("aria-describedby", "tour-instruction");
    if (add && document.activeElement !== field) add.focus({ preventScroll: true });
    if (!field) (controls[0] ?? tip.querySelector("a"))?.focus({ preventScroll: true });
    position();
    const observer = new ResizeObserver(position);
    observer.observe(target);
    if (secondary) observer.observe(secondary);
    observer.observe(tip);
    observer.observe(document.body);
    window.addEventListener("scroll", position, true);
    window.addEventListener("resize", position);
    viewport?.addEventListener("resize", position);
    viewport?.addEventListener("scroll", position);

    function guardAction(event: MouseEvent) {
      const node = event.target;
      if (!(node instanceof Node) || tip?.contains(node)) return;
      if (direction && event.type === "pointerdown" && target?.contains(node)) return;
      if (controls.some(control => control.contains(node))) return;
      event.preventDefault();
      event.stopPropagation();
    }
    function onKey(event: KeyboardEvent) {
      if (event.isComposing) return;
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        tip?.querySelector<HTMLAnchorElement>("[data-tour-exit]")?.click();
        return;
      }
      // A focused field must not implicitly submit in place of + or Save.
      if (event.key === "Enter" && (event.target instanceof HTMLInputElement || event.target instanceof HTMLTextAreaElement)) {
        event.preventDefault();
        event.stopPropagation();
        return;
      }
      if (event.key !== "Tab" || !tip) return;
      const focusable = [...controls.filter(el => !el.matches(":disabled")), ...tip.querySelectorAll<HTMLElement>("button,a")];
      const i = focusable.findIndex(el => el === document.activeElement);
      event.preventDefault();
      event.stopPropagation();
      const next = i < 0 ? 0 : (i + (event.shiftKey ? -1 : 1) + focusable.length) % focusable.length;
      focusable[next]?.focus();
    }
    document.addEventListener("pointerdown", guardAction, true);
    document.addEventListener("click", guardAction, true);
    document.addEventListener("keydown", onKey, true);
    return () => {
      observer.disconnect();
      window.removeEventListener("scroll", position, true);
      window.removeEventListener("resize", position);
      viewport?.removeEventListener("resize", position);
      viewport?.removeEventListener("scroll", position);
      for (const control of controls) control.removeAttribute("aria-describedby");
      document.removeEventListener("pointerdown", guardAction, true);
      document.removeEventListener("click", guardAction, true);
      document.removeEventListener("keydown", onKey, true);
    };
  }, [direction, reviewVersion, round, selector, step]);

  return (
    <div className="practice-tour" data-step={step} data-direction={direction}>
      <svg aria-hidden="true" className="practice-tour__shade" width="100%" height="100%">
        <mask id="tour-shade">
          <rect width="100%" height="100%" fill="white" />
          <rect id="tour-target" ref={ringRef} rx={step === "options" ? 30 : 16} />
          {(step === "translate" || step === "back") && <rect id="tour-secondary" ref={extraRef} rx="14" />}
        </mask>
        <rect width="100%" height="100%" fill="#09090e" opacity=".48" mask="url(#tour-shade)" />
        <g fill="none" stroke="var(--play)" strokeWidth="2">
          <use href="#tour-target" />
          {(step === "translate" || step === "back") && <use href="#tour-secondary" />}
        </g>
      </svg>
      <aside className="practice-tour__tip" ref={tipRef} aria-labelledby="tour-title">
        <div className="practice-tour__top">
          <div className="practice-tour__meter" aria-hidden="true">
            {Array.from({ length: steps.done[0] }, (_, i) => <i key={i} data-filled={i < index} />)}
          </div>
          <span>{index} / {steps.done[0]}</span>
          {!complete && <>
            <a data-tour-exit href="/practice" onClick={event => { event.preventDefault(); void leave("later"); }}>{t("tour.later")}</a>
            <a href="/practice" onClick={event => { event.preventDefault(); void leave("skip"); }}>{t("tour.skip")}</a>
          </>}
        </div>
        <div aria-live="polite" aria-atomic="true" className="practice-tour__copy">
          <h2 id="tour-title">{t(title, { round })}</h2>
          <p id="tour-instruction" key={step}>{instruction}</p>
        </div>
        {suggestion && (
          <button type="button" className="practice-tour__example" onClick={() => onExample(suggestion)}>
            <span lang={step === "type" ? "en" : undefined}>{suggestion}</span> <span aria-hidden="true">↗</span>
          </button>
        )}
        {direction && (
          <svg className="practice-tour__gesture" aria-hidden="true" width="104" height="28" viewBox="0 0 104 28" fill="none" stroke="currentColor">
            <path d="M14 14H95M87 6L95 14L87 22" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
            <g><circle cx="14" cy="14" r="13" fill="currentColor" fillOpacity=".15" stroke="none" />
              <circle cx="14" cy="14" r="7" fill="currentColor" stroke="var(--paper)" strokeWidth="2" /></g>
          </svg>
        )}
        {!complete && (
          <div className="practice-tour__mcp">
            <a href="/ai" target="_blank" rel="noopener noreferrer">{t("tour.connected")}</a>{" "}{t("tour.agent")}
          </div>
        )}
        {complete && (
          <footer>
            <a href="/practice?tour=1" onClick={event => { event.preventDefault(); void leave("replay"); }}>{t("tour.replay")}</a>
            <a className="practice-tour__finish" data-tour-exit href="/practice" onClick={event => { event.preventDefault(); void leave("finish"); }}>{t("tour.finish")}</a>
          </footer>
        )}
      </aside>
    </div>
  );
}
