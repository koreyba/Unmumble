import { GapList } from "./gap-list";
import type { TemplateProps } from "./session";

export function GapButtons({ rows }: TemplateProps) {
  return (
    <GapList rows={rows}
      field={({value, mark}) => <span className="exercise-gap" data-mark={mark}>{value || " "}</span>}
      below={({item, value, mark, answer, index}) => (
        <div className="exercise-options" lang="en" role="group" aria-label={`${index+1}. ${item.prompt}`}>
          {"options" in item && item.options.map(option => (
            <button type="button" key={option} data-mark={option === value ? mark : undefined}
              aria-pressed={option === value} onClick={() => answer(option)}>{option}</button>
          ))}
        </div>
      )}
    />
  );
}
