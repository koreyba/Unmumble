import { TEMPLATE_LIMITS } from "@/lib/ai-chat/exercise/templates/contract";
import {
  setFieldValue, shownFields, type Field, type FieldValue, type FieldValues, type Outcome,
} from "@/lib/ai-chat/exercise/templates/fields";
import { useTranslate } from "../interface-language";
import { Button, ChevronRightIcon, ChipButton, TextInput } from "../ui";

type Props = {
  fields: Field[];
  values: FieldValues;
  change: (index: number, entry: FieldValue) => void;
  parent?: Outcome;
};

export function ExerciseFields({ fields, values, change, parent }: Readonly<Props>) {
  const t = useTranslate();
  return shownFields(fields, values, parent).map(({field, index}) => {
    if (field.type === "text") return <p className="exercise-note" key={index} dir="auto">{field.text}</p>;
    if (field.type === "reveal") return (
      <details className="exercise-reveal" key={index}>
        <summary dir="auto"><ChevronRightIcon size={16} />{field.label}</summary>
        <div dir="auto">{field.text}</div>
      </details>
    );

    const {value = "", mark:result} = values[index] ?? {};
    const key = "answer" in field && field.answer;
    const update = (value: string, checked = true) =>
      change(index, setFieldValue(values[index], field, value, checked));
    const options = field.type === "scale" ? Array.from({length:field.max}, (_, n) => String(n+1))
      : field.type === "choice" ? field.options : [];
    return (
      <fieldset key={index} className="exercise-field">
        <legend dir="auto">{field.label}</legend>
        {field.type === "input" ? (
          <div className="exercise-field-input">
            <TextInput value={value} aria-label={field.label} autoComplete="off" autoCorrect="off"
              autoCapitalize="none" spellCheck={false} maxLength={TEMPLATE_LIMITS.word}
              invalid={result === "no"} data-mark={result}
              onChange={event => update(event.target.value, false)}
              onKeyDown={event => {
                if (key && event.key === "Enter" && !event.nativeEvent.isComposing) {
                  event.preventDefault();
                  update(value);
                }
              }} />
            {key && <Button size="sm" variant="soft" disabled={!value.trim() || result === "yes"}
              onClick={() => update(value)}>{t("exercise.check")}</Button>}
          </div>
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
