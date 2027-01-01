import { ExerciseInput } from "./fields";
import { GapList } from "./gap-list";
import type { TemplateProps } from "./session";

export function GapInput({ rows }: TemplateProps) {
  return (
    <GapList rows={rows}
      renderField={({item, value, mark, answer, locked, index, onMiss}) => (
        <ExerciseInput disabled={locked} aria-label={`${index+1}. ${item.prompt}`} invalid={mark === "no"}
          data-mark={mark} value={value} onChange={event => answer(event.target.value)} onMiss={onMiss}
        />
      )}
      renderBelow={({item}) => "hint" in item && item.hint && <small dir="auto">{item.hint}</small>}
    />
  );
}
