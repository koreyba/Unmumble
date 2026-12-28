import { useMemo, useState, type ComponentType } from "react";
import type { TemplateId } from "@/lib/ai-chat/exercise/templates/contract";
import { correct, exercisePages, responseText, reviewText, type ExerciseItem, type Template } from "@/lib/ai-chat/exercise/templates/model";
import { useTranslate } from "../interface-language";
import { Button } from "../ui";
import { AnswerPreview, type FeedbackProps } from "./answer-preview";
import { GapSelect } from "./gap-select";
import { GapButtons } from "./gap-buttons";
import { GapInput } from "./gap-input";
import { MatchTranslations } from "./match-translations";
import { Flashcards } from "./flashcards";
import { BuildSentence } from "./build-sentence";
import { exerciseStyle } from "./theme";

type Attempt = { response: string | number[]; checked: boolean };

export type Question = {
  index: number;
  item: ExerciseItem;
  value: string;
  mark: "yes" | "no" | undefined;
  order?: number[];
  answer: (response: Attempt["response"], check?: boolean) => void;
};

export type TemplateProps = Readonly<{ rows: Question[] }>;

const renderers = {
  "gap-select": GapSelect,
  "gap-buttons": GapButtons,
  "gap-input": GapInput,
  "match-translations": MatchTranslations,
  flashcards: Flashcards,
  "build-sentence": BuildSentence,
} satisfies Record<TemplateId, ComponentType<TemplateProps>>;

export function TemplateSession({ task, busy, onSubmit }: Readonly<FeedbackProps & {task: Template}>) {
  const t = useTranslate();
  const Renderer = renderers[task.template];
  const pages = useMemo(() => exercisePages(task), [task]);
  const [page, setPage] = useState(0);
  const [review, setReview] = useState(false);
  const [attempts, setAttempts] = useState<Attempt[]>(() => task.items.map(() => ({ response: "", checked: false })));
  const graded = task.template !== "flashcards";
  const answers = graded ? attempts.map(({ response }, i) => responseText(task.items[i], response)) : [];
  const solved = answers.map((value, i) => value !== "" && correct(task.items[i], value));
  const score = solved.filter(Boolean).length;
  const rows = pages[page].map((index): Question => {
    const {response, checked} = attempts[index];
    const value = answers[index] ?? "";
    const incorrect = checked && value.trim() ? "no" : undefined;
    return {
      index, value, item: task.items[index],
      order: Array.isArray(response) ? response : undefined,
      mark: solved[index] ? "yes" : incorrect,
      answer(next, check = true) {
        setReview(false);
        setAttempts(prev => prev.map((entry, i) => i === index ? {response:next, checked:check} : entry));
      },
    };
  });
  const preview = graded && reviewText(task.items, pages[page], answers);
  function go(next: number) {
    setPage(next);
    setReview(false);
  }

  return (
    <div className="exercise-template" style={exerciseStyle(task.theme)}>
      {graded && <div className="exercise-progress">
        <progress value={score} max={task.items.length} aria-label={t("exercise.title")} />
        <output>{t("exercise.score", {score, total: task.items.length})}</output>
      </div>}
      <Renderer key={page} rows={rows} />
      {pages.length > 1 && <div className="exercise-pages">
        <Button size="sm" disabled={page === 0} onClick={() => go(page-1)}>{t("trainer.previous")}</Button>
        <span aria-live="polite" aria-atomic="true">{page + 1} / {pages.length}</span>
        <Button size="sm" disabled={page === pages.length-1} onClick={() => go(page+1)}>{t("trainer.next")}</Button>
      </div>}
      {graded && <div className="exercise-footer">
        {task.template === "gap-input" && <small>{t("exercise.privacy")}</small>}
        {task.template === "match-translations" && <small>{t("exercise.drag")}</small>}
        {!review && preview && <Button variant="ghost" size="sm" onClick={() => setReview(true)}>
          {t("exercise.review")}
        </Button>}
      </div>}
      {review && preview && <AnswerPreview answer={preview} busy={busy} onSubmit={answer => {
        setReview(false);
        onSubmit(answer);
      }} />}
    </div>
  );
}
