import type { ComponentProps } from "react";
import { TEMPLATE_LIMITS } from "@/lib/ai-chat/exercise/templates/contract";
import {
  editField, grade, shownFields, type Field, type FieldValue, type FieldValues, type Outcome,
} from "@/lib/ai-chat/exercise/templates/fields";
import { useTranslate } from "../interface-language";
import { ChevronRightIcon, ChipButton, TextInput } from "../ui";

export function ExerciseInput({ onMiss, ...props }: ComponentProps<typeof TextInput> & {onMiss?: () => void}) {
  return <TextInput autoCapitalize="none" autoComplete="off" autoCorrect="off" spellCheck={false}
    maxLength={TEMPLATE_LIMITS.word} {...props} onBlur={event => {
      if (!onMiss) return;
      // A hint revealed on mousedown can move the pressed button out from
      // under the pointer. Let the browser determine the release target first.
      if (!event.relatedTarget?.matches("button:active")) return onMiss();
      const controller = new AbortController();
      const finish = () => { controller.abort(); onMiss(); };
      for (const type of ["mouseup", "pointercancel", "blur"]) {
        window.addEventListener(type, finish, {signal:controller.signal});
      }
    }} />;
}

type Props = {
  fields: Field[];
  values: FieldValues;
  change: (index: number, entry: FieldValue) => void;
  parent?: Outcome;
  immediateFeedback?: boolean;
};

export function ExerciseFields({ fields, values, change, parent, immediateFeedback }: Readonly<Props>) {
  const t = useTranslate();
  return shownFields(fields, values, parent).map(({field, index}) => {
    if (field.type === "text") return <p className="exercise-note" key={index} dir="auto">{field.text}</p>;
    if (field.type === "reveal") return (
      <details className="exercise-reveal" key={index}>
        <summary dir="auto"><ChevronRightIcon size={16} />{field.label}</summary>
        <div dir="auto">{field.text}</div>
      </details>
    );

    const entry = values[index];
    const {value = "", mark:result} = entry ?? {};
    const answer = immediateFeedback && "answer" in field ? field.answer : undefined;
    const update = (value: string) => change(index, editField(entry, value, answer, field.type === "input"));
    const options = field.type === "scale" ? Array.from({length:field.max}, (_, n) => String(n+1))
      : field.type === "choice" ? field.options : [];
    return (
      <fieldset key={index} className="exercise-field">
        <legend dir="auto">{field.label}</legend>
        {field.type === "input" ? (
          <ExerciseInput value={value} aria-label={field.label}
            invalid={result === "no"} data-mark={result}
            onMiss={entry?.pendingMiss ? () => change(index, {value, ...grade(entry.misses, false)}) : undefined}
            onChange={event => update(event.target.value)} />
        ) : (
          <div className="exercise-field-options" data-type={field.type}>
            {options.map(option => <ChipButton key={option} active={value === option}
              data-mark={value === option ? result : undefined} onClick={() => update(option)}>
              {option}
            </ChipButton>)}
          </div>
        )}
        {result && <output data-mark={result}>{t(result === "yes" ? "exercise.correct" : "exercise.retry")}</output>}
      </fieldset>
    );
  });
}
