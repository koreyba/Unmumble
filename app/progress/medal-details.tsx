import { useEffect, type CSSProperties } from "react";
import { useTranslate } from "@/app/components/interface-language";
import { BottomSheet, ButtonLink, ChevronRightIcon, CloseIcon, IconButton } from "@/app/components/ui";
import { MILESTONES, STAR_BONUS, type PersonalProgress } from "@/lib/progress/model";
import { Medal, Spark } from "./art";
import "./medal-details.css";

const destinations = {
  saved: ["/library", "nav.library"],
  reviews: ["/practice?tab=review", "practice.review"],
  learned: ["/practice?tab=learnt", "practice.learned"],
  listened: ["/library", "nav.library"],
  videos: ["/videos", "nav.videos"],
  words: ["/chat", "chat.title"],
} as const;

export function MedalDetails({ personal, index, onChange, onClose }: {
  personal: PersonalProgress;
  index: number;
  onChange: (index: number) => void;
  onClose: () => void;
}) {
  const t = useTranslate();
  const { badges } = personal;
  const previous = (index + badges.length - 1) % badges.length;
  const next = (index + 1) % badges.length;
  const { id, stars, count, next: target } = badges[index];
  const [href, label] = destinations[id];
  const thresholds = MILESTONES[id];
  const last = thresholds[stars - 1] ?? 0;
  const fraction = target ? Math.max(0, (count - last) / (target - last)) : 0;
  const progress = (stars + fraction) / thresholds.length;
  const title = t("progress." + id);

  useEffect(() => {
    function navigate(event: KeyboardEvent) {
      if (event.altKey || event.metaKey || event.ctrlKey) return;
      if (event.key === "ArrowLeft") onChange(previous);
      if (event.key === "ArrowRight") onChange(next);
    }
    document.addEventListener("keydown", navigate);
    return () => document.removeEventListener("keydown", navigate);
  }, [previous, next, onChange]);

  return (
    <BottomSheet open onClose={onClose} label={title}>
      <section className="medal-details" data-track={id}>
        <header>
          <span>{t("progress.achievements")} · {index + 1}/{badges.length}</span>
          <IconButton variant="ghost" pill label={t("common.close")} onClick={onClose}><CloseIcon /></IconButton>
        </header>
        <div className="medal-stage">
          <IconButton pill label={t("trainer.previous")} onClick={() => onChange(previous)}><ChevronRightIcon /></IconButton>
          <div className="medal-showcase" key={id} aria-hidden="true">
            <Medal id={id} />
            <i /><i /><i /><i />
          </div>
          <IconButton pill label={t("trainer.next")} onClick={() => onChange(next)}><ChevronRightIcon /></IconButton>
        </div>
        <div aria-live="polite" aria-atomic="true">
          {/* Keep the arrows stationary while paging through different-length translations. */}
          <div className="medal-caption">
            {badges.map(badge => (
              <div key={badge.id} aria-hidden={badge.id !== id}>
                <h2>{t("progress." + badge.id)} · {badge.count}</h2>
                <p>{t("progress.hint." + badge.id)}</p>
              </div>
            ))}
          </div>
          <div className="medal-levels" style={{ "--earned": progress } as CSSProperties}
            role="img" aria-label={t("progress.stars", { count: stars }) + " · " + thresholds.join(", ")}>
            {thresholds.map((threshold, i) => (
              <span key={threshold} data-earned={stars > i}>
                <Spark filled={stars > i} />
                {threshold}
              </span>
            ))}
          </div>
          <strong>{target ? t("progress.toNext", { count: target - count }) : t("progress.allStars")}</strong>
          <span className="medal-value">{`${stars * STAR_BONUS} / ${thresholds.length * STAR_BONUS} XP`}</span>
        </div>
        <ButtonLink native variant="primary" pill block href={href}>{t(label)} <ChevronRightIcon size={16} /></ButtonLink>
      </section>
    </BottomSheet>
  );
}
