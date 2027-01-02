import { clientLanguage } from "@/lib/learning-language";
import type { ReactNode } from "react";
import { useTranslate } from "../interface-language";
import { CheckIcon } from "../ui";
import type { Question, TemplateProps } from "./session";

export function GapList({ rows, renderField, renderBelow }: TemplateProps & {
  renderField: (row: Question) => ReactNode;
  renderBelow?: (row: Question) => ReactNode;
}) {
  const t = useTranslate();
  return (
    <ol className="exercise-rows" start={rows[0].index + 1}>
      {rows.map(row => {
        const [before, after] = row.item.prompt.split("___");
        return (
          <li key={row.index}>
            <span className="exercise-index" aria-hidden="true" data-mark={row.mark}>{row.index + 1}</span>
            <div className="exercise-line">
              <span className="exercise-sentence" lang={clientLanguage()}>{before}{renderField(row)}{after}</span>
              <output data-mark={row.mark}>
                {row.mark === "yes" && <><CheckIcon size={15} />{t("exercise.correct")}</>}
                {row.mark === "no" && !row.locked && t("exercise.retry")}
              </output>
            </div>
            {renderBelow?.(row)}
            {row.extras}
          </li>
        );
      })}
    </ol>
  );
}
