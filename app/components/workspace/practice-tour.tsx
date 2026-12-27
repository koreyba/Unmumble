import "../../styles/practice-tour.css";
import { useLayoutEffect, useRef } from "react";
import { type Translate, useTranslate } from "@/app/components/interface-language";
import { REVIEW_EXAMPLES } from "@/lib/review-examples";
import type { ReviewBoard } from "@/lib/vocabulary/review-board";
import type { Phrase, PhraseStatus } from "./model";
import { findBoardItem } from "./repeat-format";

export const TOUR_EXAMPLE = "figure out";

export function tourEntry(text: string, t: Translate) {
  const example = REVIEW_EXAMPLES.find(item => item.text === text.toLowerCase());
  return example ? { text, translation: t(example.translation), context: example.context } : { text };
}

const row = ".phrase-row--practice";
const learning = '[data-practice-tab="learning_now"]';
const steps = {
  type: [1, ".practice-search", "tour.add", "tour.type"],
  save: [1, ".practice-search", "practice.toLearn", "tour.save"],
  listen: [2, ".phrase-row--practice .phrase-row__play", "tour.listen", "tour.play"],
  move: [3, row, "practice.learning", "tour.move"],
  learning: [3, learning, "practice.learning", "tour.openLearning"],
  review: [4, "[data-review-tab]", "practice.review", "tour.review"],
  schedule: [4, "[data-add-to-review]", "repeat.addToReview", "tour.schedule"],
  recall: [4, '.repeat-due [data-primary="true"]', "tour.recall", "tour.recallHint"],
  rate: [4, ".repeat-due .repeat-row__answer", "tour.rate", "tour.rateHint"],
  back: [5, learning, "tour.scheduled", "tour.back"],
  mark: [5, row, "practice.learned", "tour.mark"],
  learned: [6, '[data-practice-tab="learnt"]', "practice.learned", "tour.openLearned"],
  restore: [6, row, "tour.restore", "tour.left"],
  done: [6, row, "tour.done", "tour.summary"],
} as const;

export type TourStep = keyof typeof steps;

export function currentTourStep({ tab, phrase, board, search, listened, restored, revealed }: {
  tab: PhraseStatus | "review";
  phrase?: Phrase;
  board: ReviewBoard | null;
  search: string;
  listened: boolean;
  restored: boolean;
  revealed: boolean;
}): TourStep {
  if (!phrase) return search.trim() ? "save" : "type";
  if (restored) return "done";
  if (phrase.status === "to_learn") return listened ? "move" : "listen";
  if (phrase.status === "learnt") return tab === "learnt" ? "restore" : "learned";
  if (tab === "review" && board?.dueToday.length) return revealed ? "rate" : "recall";
  if (findBoardItem(board, phrase.id)) return tab === "review" ? "back" : "mark";
  if (tab === "review") return "schedule";
  return tab === "learning_now" ? "review" : "learning";
}

export function swipeDirection(step: TourStep | null) {
  if (step === "move" || step === "mark") return "right";
  if (step === "restore") return "left";
}

const clamp = (x: number, min: number, max: number) => Math.max(min, Math.min(x, max));

export function PracticeTour({ step, onExample, onNext, onSwipe, onRepeat, round, reviewVersion }: Readonly<{
  step: TourStep;
  onExample: () => void;
  onNext: () => void;
  onSwipe: () => void;
  onRepeat: () => void;
  round: number;
  reviewVersion?: string;
}>) {
  const t = useTranslate();
  const [index, selector, title, copy] = steps[step];
  const tipRef = useRef<HTMLElement>(null);
  const ringRef = useRef<HTMLDivElement>(null);
  const direction = swipeDirection(step);
  const complete = step === "done" || step === "restore";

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

    const viewport = window.visualViewport;
    const position = () => {
      const area = target.getBoundingClientRect();
      const anchor = (step === "save" ? target.querySelector("button") : null)?.getBoundingClientRect() ?? area;
      const center = anchor.left + anchor.width / 2;
      const top = viewport?.offsetTop ?? 0;
      const bottom = top + (viewport?.height ?? window.innerHeight);
      const left = clamp(center - tip.offsetWidth / 2, 12, window.innerWidth - tip.offsetWidth - 12);
      const above = bottom - area.bottom < tip.offsetHeight + 32 && area.top - top > bottom - area.bottom;
      const y = above ? area.top - tip.offsetHeight - 20 : area.bottom + 20;
      Object.assign(ring.style, {
        left: area.left - 4 + "px", top: area.top - 4 + "px",
        width: area.width + 8 + "px", height: area.height + 8 + "px",
      });
      tip.dataset.side = above ? "top" : "bottom";
      tip.style.left = left + "px";
      tip.style.top = clamp(y, top + 8, bottom - tip.offsetHeight - 8) + "px";
      tip.style.setProperty("--pointer", clamp(center - left, 22, tip.offsetWidth - 22) + "px");
    };

    const field = target.querySelector("input");
    const ratings = [...target.querySelectorAll<HTMLElement>(".repeat-rating-btn")];
    const control = field ?? ratings[0] ?? (step === "done" || direction ? null : target);
    const rect = target.getBoundingClientRect();
    if (rect.left < 0 || rect.right > window.innerWidth || rect.top < 0 || rect.bottom > window.innerHeight - 65) {
      target.scrollIntoView({ block: "center", inline: "nearest", behavior: "instant" });
    }
    control?.setAttribute("aria-describedby", "tour-instruction");
    if (!field) (control ?? tip.querySelector("button") ?? tip.querySelector("a"))?.focus({ preventScroll: true });
    position();
    const observer = new ResizeObserver(position);
    observer.observe(target);
    observer.observe(tip);
    observer.observe(document.body);
    window.addEventListener("scroll", position, true);
    window.addEventListener("resize", position);
    viewport?.addEventListener("resize", position);
    viewport?.addEventListener("scroll", position);

    function guardAction(event: MouseEvent) {
      if (!(event.target instanceof Node) || tip?.contains(event.target)) return;
      const allowed = step === "rate" ? ratings.some(button => button.contains(event.target as Node))
        : step !== "done" && (!direction || event.type === "pointerdown");
      if (allowed && target?.contains(event.target)) return;
      event.preventDefault();
      event.stopPropagation();
    }
    function onKey(event: KeyboardEvent) {
      if (event.key === "Escape") tip?.querySelector<HTMLAnchorElement>('a[href="/practice"]')?.click();
      if (direction && event.key === (direction === "right" ? "ArrowRight" : "ArrowLeft")) {
        event.preventDefault();
        event.stopPropagation();
        tip?.querySelector<HTMLButtonElement>(".practice-tour__gesture")?.click();
      }
      if (event.key !== "Tab" || !tip || !target) return;
      const controls = [
        ...(control ? [control] : []),
        ...ratings.slice(1),
        ...target.querySelectorAll<HTMLElement>(".practice-search__add"),
        ...tip.querySelectorAll<HTMLElement>("button,a"),
      ];
      const i = controls.findIndex(el => el === document.activeElement);
      event.preventDefault();
      event.stopPropagation();
      const next = i < 0 ? 0 : (i + (event.shiftKey ? -1 : 1) + controls.length) % controls.length;
      controls[next]?.focus();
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
      control?.removeAttribute("aria-describedby");
      document.removeEventListener("pointerdown", guardAction, true);
      document.removeEventListener("click", guardAction, true);
      document.removeEventListener("keydown", onKey, true);
    };
  }, [direction, reviewVersion, round, selector, step]);

  return (
    <div className="practice-tour" data-step={step} data-direction={direction}>
      <div aria-hidden="true" className="practice-tour__ring" ref={ringRef} />
      <aside className="practice-tour__tip" ref={tipRef} aria-labelledby="tour-title">
        <div className="practice-tour__top">
          <div className="practice-tour__meter" aria-hidden="true">
            {Array.from({ length: 6 }, (_, i) => <i key={i} data-filled={i < index} />)}
          </div>
          <span>{index} / 6</span>
          {!complete && <a href="/practice">{t("tour.skip")}</a>}
        </div>
        <div aria-live="polite" aria-atomic="true" className="practice-tour__copy">
          <h2 id="tour-title">{t(title, { round })}</h2>
          <p id="tour-instruction" key={step}>{t(copy)}</p>
        </div>
        {step === "type" && (
          <button type="button" className="practice-tour__example" onClick={onExample}>
            <span lang="en">{TOUR_EXAMPLE}</span> <span aria-hidden="true">↗</span>
          </button>
        )}
        {direction && (
          <button type="button" className="practice-tour__gesture" aria-label={t(copy)} onClick={onSwipe}>
            <svg aria-hidden="true" width="104" height="28" viewBox="0 0 104 28" fill="none" stroke="currentColor">
              <path d="M14 14H95M87 6L95 14L87 22" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
              <g><circle cx="14" cy="14" r="13" fill="currentColor" fillOpacity=".15" stroke="none" />
                <circle cx="14" cy="14" r="7" fill="currentColor" stroke="var(--paper)" strokeWidth="2" /></g>
            </svg>
          </button>
        )}
        {step === "listen" && (
          <footer><button type="button" onClick={onNext}>{t("trainer.next")} <span aria-hidden="true">→</span></button></footer>
        )}
        {step === "back" && (
          <footer><button type="button" onClick={onRepeat}>{t("tour.repeat")}</button></footer>
        )}
        {complete && (
          <footer>
            <a href="/practice?tour=1">{t("tour.replay")}</a>
            <a className="practice-tour__finish" href="/practice">{t("tour.finish")}</a>
          </footer>
        )}
      </aside>
    </div>
  );
}
