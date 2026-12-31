import { useMemo, useState, type ComponentType, type ReactNode } from "react";
import type { TemplateId } from "@/lib/ai-chat/exercise/templates/contract";
import { fieldAnswers, type FieldValues, type Outcome } from "@/lib/ai-chat/exercise/templates/fields";
import {
  correct, exercisePages, responseText, reviewText, rowFields, type ExerciseItem, type Template,
} from "@/lib/ai-chat/exercise/templates/model";
import { useTranslate } from "../interface-language";
import { Button } from "../ui";
import { Review, type FeedbackProps } from "./answer-preview";
import { GapSelect } from "./gap-select";
import { GapButtons } from "./gap-buttons";
import { GapInput } from "./gap-input";
import { MatchTranslations } from "./match-translations";
import { Flashcards } from "./flashcards";
import { BuildSentence } from "./build-sentence";
import { exerciseStyle } from "./theme";
import { ExerciseFields } from "./fields";

type Attempt = { response: string | number[]; checked: boolean; misses: number; fields: FieldValues };
const empty = (): Attempt => ({ response: "", checked: false, misses: 0, fields: {} });

export type Question = {
  index: number;
  item: ExerciseItem;
  value: string;
  mark: "yes" | "no" | undefined;
  order?: number[];
  locked: boolean;
  extras: ReactNode;
  miss: () => void;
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
  const [attempts, setAttempts] = useState<Attempt[]>(() => task.items.map(empty));
  const graded = task.template !== "flashcards";
  const answers = graded ? attempts.map(({ response }, i) => responseText(task.items[i], response)) : [];
  const solved = answers.map((value, i) => value !== "" && correct(task.items[i], value));
  const score = solved.filter(Boolean).length;
  const preview: string[] = [];
  const privacy = task.template === "gap-input" || pages[page].some(i =>
    rowFields(task, task.items[i]).some(f => f.type === "input"));
  const rows = pages[page].map((index): Question => {
    const {response, checked, misses, fields} = attempts[index];
    const value = answers[index] ?? "";
    const item = task.items[index];
    const missed = checked && (value.trim() || task.template === "match-translations");
    const mark = solved[index] ? "yes" : missed ? "no" : undefined;
    const locked = !!task.maxAttempts && misses >= task.maxAttempts;
    const list = rowFields(task, item);
    const parent: Outcome | undefined = graded ? {mark, misses} : undefined;
    if (graded && value.trim()) preview.push(reviewText(task.items, [index], answers));
    for (const text of fieldAnswers(list, fields, parent)) preview.push((index+1) + ". " + text);

    function update(change: (entry: Attempt) => Attempt) {
      setReview(false);
      setAttempts(prev => prev.map((entry, i) => i === index ? change(entry) : entry));
    }
    return {
      index, value, item, mark, locked,
      order: Array.isArray(response) ? response : undefined,
      extras: <>
        {task.maxAttempts && !solved[index] && (
          <div className="exercise-attempts">
            <small>{t("exercise.attempts", {used:misses, total:task.maxAttempts})}</small>
            {locked && <Button size="sm" variant="ghost" onClick={() => update(empty)}>{t("exercise.retryItem")}</Button>}
          </div>
        )}
        <ExerciseFields fields={list} values={fields} parent={parent}
          change={(id, value) => update(entry => ({...entry, fields:{...entry.fields, [id]:value}}))} />
      </>,
      miss() {
        update(entry => ({...entry, checked:true, misses:entry.misses+1}));
      },
      answer(next, check = true) {
        if (locked) return;
        const text = responseText(item, next);
        update(entry => {
          const repeated = entry.checked && entry.response === next;
          const miss = check && !repeated && text.trim() && !correct(item, text);
          return {...entry, response:next, checked:check, misses:entry.misses + (miss ? 1 : 0)};
        });
      },
    };
  });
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
      {(task.template === "build-sentence" || task.template === "flashcards") && <div key={"fields-"+page}>{rows[0].extras}</div>}
      {pages.length > 1 && <div className="exercise-pages">
        <Button size="sm" disabled={page === 0} onClick={() => go(page-1)}>{t("trainer.previous")}</Button>
        <span aria-live="polite" aria-atomic="true">{page + 1} / {pages.length}</span>
        <Button size="sm" disabled={page === pages.length-1} onClick={() => go(page+1)}>{t("trainer.next")}</Button>
      </div>}
      <Review privacy={privacy} matching={task.template === "match-translations"}
        preview={preview.join("\n")} review={review} setReview={setReview} busy={busy} onSubmit={onSubmit} />
    </div>
  );
}
