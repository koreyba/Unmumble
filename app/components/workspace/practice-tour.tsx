import "../../styles/practice-tour.css";
import { useLayoutEffect, useRef, useState } from "react";
import { useTranslate } from "@/app/components/interface-language";
import type { ReviewBoard } from "@/lib/vocabulary/review-board";
import type { Phrase, PhraseStatus } from "./model";
import { findBoardItem } from "./repeat-format";

type TourProps = {
  tab: PhraseStatus | "review";
  phrase?: Phrase;
  board: ReviewBoard | null;
  search: string;
  menuOpen: boolean;
  canSpeak: boolean;
  dragging: boolean;
};

const options = ".phrase-row__actions button";
const primary = ".ui-sheet__actions .ui-button--primary";
const learning = '[data-practice-tab="learning_now"]';
const steps = {
  type: [1, ".practice-search", "tour.add", "tour.type"],
  save: [1, ".practice-search", "practice.toLearn", "tour.save"],
  listen: [2, ".phrase-row__speak", "tour.listen", "tour.speaker"],
  move: [3, options, "practice.learning", "tour.move"],
  start: [3, primary, "practice.learning", "tour.start"],
  learning: [3, learning, "practice.learning", "tour.openLearning"],
  review: [4, "[data-review-tab]", "practice.review", "tour.review"],
  schedule: [4, "[data-add-to-review]", "repeat.addToReview", "tour.schedule"],
  back: [5, learning, "tour.scheduled", "tour.back"],
  mark: [5, options, "practice.learned", "tour.mark"],
  confirm: [5, primary, "practice.learned", "tour.confirm"],
  learned: [6, '[data-practice-tab="learnt"]', "practice.learned", "tour.openLearned"],
  done: [6, ".phrase-row--practice", "tour.done", "tour.summary"],
} as const;

// Follow the result of each action, including moves made by dragging instead of using the menu.
function currentStep({ phrase, tab, board, search, menuOpen, canSpeak }: TourProps, listened: boolean) {
  if (!phrase) return search.trim() ? "save" : "type";
  if (phrase.status === "to_learn") {
    if (menuOpen) return "start";
    return canSpeak && !listened ? "listen" : "move";
  }
  if (phrase.status === "learnt") return tab === "learnt" ? "done" : "learned";
  if (menuOpen) return "confirm";
  if (findBoardItem(board, phrase.id)) return tab === "review" ? "back" : "mark";
  if (tab === "review") return "schedule";
  return tab === "learning_now" ? "review" : "learning";
}

const clamp = (x: number, min: number, max: number) => Math.max(min, Math.min(x, max));

export function PracticeTour(props: Readonly<TourProps>) {
  const t = useTranslate();
  const [listened, setListened] = useState(false);
  const step = currentStep(props, listened);
  const [index, selector, title, copy] = steps[step];
  const tipRef = useRef<HTMLElement>(null);
  const ringRef = useRef<HTMLDivElement>(null);
  const { dragging, menuOpen } = props;

  useLayoutEffect(() => {
    const target = document.querySelector<HTMLElement>(selector);
    const tip = tipRef.current;
    const ring = ringRef.current;
    if (!tip || !ring || !target || dragging) return;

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
    const control = field ?? (step === "done" ? null : target);
    const rect = target.getBoundingClientRect();
    if (rect.left < 0 || rect.right > window.innerWidth || rect.top < 0 || rect.bottom > window.innerHeight - 65) {
      target.scrollIntoView({ block: "center", inline: "nearest", behavior: "instant" });
    }
    if (!field && !menuOpen) (control ?? tip.querySelector("a"))?.focus({ preventScroll: true });
    position();
    const observer = new ResizeObserver(position);
    observer.observe(target);
    observer.observe(tip);
    observer.observe(document.body);
    window.addEventListener("scroll", position, true);
    window.addEventListener("resize", position);
    viewport?.addEventListener("resize", position);
    viewport?.addEventListener("scroll", position);

    // Keep the spotlight on real controls so native input, speech and drag gestures still work.
    function onClick(event: MouseEvent) {
      if (!(event.target instanceof Node) || tip?.contains(event.target)) return;
      if (step !== "done" && target?.contains(event.target)) {
        if (step === "listen") setListened(true);
        return;
      }
      if (menuOpen && event.target instanceof Element && event.target.closest(".ui-sheet-backdrop")) return;
      event.preventDefault();
      event.stopPropagation();
    }
    function onKey(event: KeyboardEvent) {
      if (event.key === "Escape" && !menuOpen) {
        tip?.querySelector<HTMLAnchorElement>('a[href="/practice"]')?.click();
      }
      if (event.key !== "Tab" || !tip || !target) return;
      const controls = [...(control ? [control] : []), ...target.querySelectorAll<HTMLElement>(".practice-search__add"),
        ...tip.querySelectorAll<HTMLElement>("button,a")];
      const i = controls.findIndex(el => el === document.activeElement);
      event.preventDefault();
      event.stopPropagation();
      controls[(i + (event.shiftKey ? -1 : 1) + controls.length) % controls.length]?.focus();
    }
    document.addEventListener("click", onClick, true);
    document.addEventListener("keydown", onKey, true);
    return () => {
      observer.disconnect();
      window.removeEventListener("scroll", position, true);
      window.removeEventListener("resize", position);
      viewport?.removeEventListener("resize", position);
      viewport?.removeEventListener("scroll", position);
      document.removeEventListener("click", onClick, true);
      document.removeEventListener("keydown", onKey, true);
    };
  }, [dragging, menuOpen, selector, step, props.board]);

  if (dragging) return null;
  return (
    <div className="practice-tour" data-step={step}>
      <div aria-hidden="true" className="practice-tour__ring" ref={ringRef} />
      <aside className="practice-tour__tip" ref={tipRef} aria-labelledby="tour-title">
        <div className="practice-tour__top">
          <div className="practice-tour__meter" aria-hidden="true">
            {Array.from({ length: 6 }, (_, i) => <i key={i} data-filled={i < index} />)}
          </div>
          <span>{index} / 6</span>
          {step !== "done" && <a href="/practice">{t("tour.skip")}</a>}
        </div>
        <div aria-live="polite" aria-atomic="true" key={step} className="practice-tour__copy">
          <h2 id="tour-title">{t(title)}</h2>
          <p>{t(copy, { action: t(step === "start" ? "phrase.startLearning" : "phrase.markLearned") })}</p>
        </div>
        {step === "listen" && (
          <footer><button type="button" onClick={() => setListened(true)}>{t("trainer.next")} →</button></footer>
        )}
        {step === "done" && (
          <footer>
            <a href="/practice?tour=1">{t("tour.replay")}</a>
            <a className="practice-tour__finish" href="/practice">{t("tour.finish")}</a>
          </footer>
        )}
      </aside>
    </div>
  );
}
