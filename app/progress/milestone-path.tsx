import type { CSSProperties } from "react";
import { useTranslate } from "@/app/components/interface-language";
import { milestone, stageProgress, type Badge } from "@/lib/progress/milestones";
import { Spark } from "./art";
import "./milestone-path.css";

export function MilestonePath({ badge }: { badge: Badge }) {
  const t = useTranslate();
  const { id, stars, count, next } = badge;
  // A fixed window leaves space for two future goals without rendering the entire history.
  const first = Math.max(0, stars - 1);
  const levels = [first, first + 1, first + 2, first + 3];
  const fraction = stageProgress(badge);
  const labels = levels.map(level => milestone(id, level));

  return (
    <span className="medal-levels" role="img"
      aria-label={`${t("progress.stars", { count: stars })} · ${count} / ${next} · ${labels.join(", ")}`}
      style={{ "--fraction": fraction } as CSSProperties}>
      {levels.map((level, index) => (
        <span key={level} data-earned={level > 0 && level <= stars}
          data-next={level === stars + 1} data-start={level === 0} data-moving={fraction > 0}>
          {index > 0 && <i className="medal-link" />}
          <span className="medal-stop">{level > 0 && <Spark filled={level <= stars} />}</span>
          {labels[index]}
        </span>
      ))}
    </span>
  );
}
