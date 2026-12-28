import type { ReactNode } from "react";
import { useTranslate } from "../interface-language";
import type { Question, TemplateProps } from "./session";

export function GapList({ rows, field, below }: TemplateProps & {
  field: (row: Question) => ReactNode;
  below?: (row: Question) => ReactNode;
}) {
  const t = useTranslate();
  return (
    <ol className="exercise-rows" start={rows[0].index + 1}>
      {rows.map(row => {
        const [before, after] = row.item.prompt.split("___");
        return (
          <li key={row.index}>
            <div className="exercise-line">
              <span className="exercise-sentence" lang="en">{before}{field(row)}{after}</span>
              <span role="status" data-mark={row.mark}>
                {row.mark === "yes" && <>✓ {t("exercise.correct")}</>}
                {row.mark === "no" && t("exercise.retry")}
              </span>
            </div>
            {below?.(row)}
          </li>
        );
      })}
    </ol>
  );
}
