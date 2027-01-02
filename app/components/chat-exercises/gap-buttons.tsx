import { clientLanguage } from "@/lib/learning-language";
import { GapList } from "./gap-list";
import { ChipButton } from "../ui";
import type { TemplateProps } from "./session";

export function GapButtons({ rows }: TemplateProps) {
  return (
    <GapList rows={rows}
      renderField={({value, mark}) => <span className="exercise-gap" data-mark={mark}>{value || " "}</span>}
      renderBelow={({item, value, mark, answer, locked, index}) => (
        <fieldset className="exercise-options" lang={clientLanguage()} aria-label={`${index+1}. ${item.prompt}`}>
          {"options" in item && item.options.map(option => (
            <ChipButton disabled={locked} key={option} data-mark={option === value ? mark : undefined}
              active={option === value} onClick={() => answer(option)}>{option}</ChipButton>
          ))}
        </fieldset>
      )}
    />
  );
}
