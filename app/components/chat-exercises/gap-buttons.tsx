import { GapList } from "./gap-list";
import type { TemplateProps } from "./session";

export function GapButtons({ rows }: TemplateProps) {
  return (
    <GapList rows={rows}
      renderField={({value, mark}) => <span className="exercise-gap" data-mark={mark}>{value || " "}</span>}
      renderBelow={({item, value, mark, answer, index}) => (
        <fieldset className="exercise-options" lang="en" aria-label={`${index+1}. ${item.prompt}`}>
          {"options" in item && item.options.map(option => (
            <button type="button" key={option} data-mark={option === value ? mark : undefined}
              aria-pressed={option === value} onClick={() => answer(option)}>{option}</button>
          ))}
        </fieldset>
      )}
    />
  );
}
