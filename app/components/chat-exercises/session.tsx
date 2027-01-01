import { useMemo, useState, type ComponentType, type ReactNode } from "react";
import type { TemplateId } from "@/lib/ai-chat/exercise/templates/contract";
import {
  checkFields, fieldAnswers, grade, pendingFields, type FieldValues, type Outcome,
} from "@/lib/ai-chat/exercise/templates/fields";
import {
  correct, exercisePages, responseText, reviewText, rowFields, type ExerciseItem, type Template,
} from "@/lib/ai-chat/exercise/templates/model";
import { useTranslate } from "../interface-language";
import { Button } from "../ui";
import { ExerciseFooter, type FeedbackProps } from "./answer-preview";
import { GapSelect } from "./gap-select";
import { GapButtons } from "./gap-buttons";
import { GapInput } from "./gap-input";
import { MatchTranslations } from "./match-translations";
import { Flashcards } from "./flashcards";
import { BuildSentence } from "./build-sentence";
import { exerciseStyle } from "./theme";
import { ExerciseFields } from "./fields";

type Attempt = Outcome & { response: string | number[]; fields: FieldValues };
const empty = (): Attempt => ({ response: "", mark: undefined, misses: 0, fields: {} });

export type Question = {
  index: number;
  item: ExerciseItem;
  value: string;
  mark: "yes" | "no" | undefined;
  order?: number[];
  locked: boolean;
  extras: ReactNode;
  answer: (response: Attempt["response"]) => void;
  onMiss?: () => void;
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
  const current = pages[page];
  const answers = attempts.map(({ response, mark }, i) => responseText(task.items[i], response, mark === "yes"));
  const score = attempts.filter(entry => entry.mark === "yes").length;
  const preview: string[] = [];
  const pending: string[] = [];
  const groups = current.map(index => {
    const parent = graded ? attempts[index] : undefined;
    const list = rowFields(task, task.items[index]);
    const extras = task.immediateFeedback ? [] : pendingFields(list, attempts[index].fields, parent);
    if (!task.immediateFeedback && parent && !parent.mark) pending.push(answers[index]);
    for (const field of extras) pending.push(field.value);
    return {index, parent, list, extras};
  });
  const privacy = task.template === "gap-input" || groups.some(({list}) => list.some(f => f.type === "input"));

  function checkPage() {
    const next = [...attempts];
    for (const {index, parent, extras} of groups) {
      const entry = attempts[index];
      const fields = checkFields(entry.fields, extras);
      const result = parent && !parent.mark ? grade(entry.misses, correct(task.items[index], answers[index])) : undefined;
      next[index] = {...entry, ...result, fields};
    }
    setAttempts(next);
  }

  const rows = groups.map(({index, parent, list}): Question => {
    const {response, mark, misses, fields} = attempts[index];
    const value = answers[index];
    const item = task.items[index];
    const locked = !!task.maxAttempts && misses >= task.maxAttempts;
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
        {task.maxAttempts && mark !== "yes" && (
          <div className="exercise-attempts">
            <small>{t("exercise.attempts", {used:misses, total:task.maxAttempts})}</small>
            {locked && <Button size="sm" variant="ghost" onClick={() => update(empty)}>{t("exercise.retryItem")}</Button>}
          </div>
        )}
        <ExerciseFields fields={list} values={fields} parent={parent} immediateFeedback={task.immediateFeedback}
          change={(id, value) => update(entry => ({...entry, fields:{...entry.fields, [id]:value}}))} />
      </>,
      onMiss: parent?.pendingMiss ? () => update(entry => ({...entry, ...grade(entry.misses, false)})) : undefined,
      answer(next) {
        if (locked || next === response) return;
        const text = task.immediateFeedback ? responseText(item, next, false) : "";
        const passed = text.trim() ? correct(item, text) : undefined;
        update(entry => ({...entry, response:next, ...grade(entry.misses, passed, task.template === "gap-input")}));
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
        <progress className="ui-progress" value={score} max={task.items.length} aria-label={t("exercise.title")} />
        <output>{t("exercise.score", {score, total: task.items.length})}</output>
      </div>}
      <Renderer key={page} rows={rows} />
      {(task.template === "build-sentence" || task.template === "flashcards") && <div key={"fields-"+page}>{rows[0].extras}</div>}
      {pages.length > 1 && <div className="exercise-pages">
        <Button size="sm" disabled={page === 0} onClick={() => go(page-1)}>{t("trainer.previous")}</Button>
        <span aria-live="polite" aria-atomic="true">{page + 1} / {pages.length}</span>
        {(task.template !== "flashcards" || page < pages.length-1) &&
          <Button size="sm" disabled={page === pages.length-1} onClick={() => go(page+1)}>{t("trainer.next")}</Button>}
      </div>}
      <ExerciseFooter pending={pending} onCheck={checkPage} privacy={privacy} matching={task.template === "match-translations"}
        preview={preview.join("\n")} review={review} setReview={setReview} busy={busy} onSubmit={onSubmit} />
    </div>
  );
}
