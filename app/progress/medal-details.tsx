import { clientLanguage, languages } from "@/lib/learning-language";
import { useEffect } from "react";
import { useTranslate } from "@/app/components/interface-language";
import { BottomSheet, ButtonLink, ChevronRightIcon, CloseIcon, IconButton } from "@/app/components/ui";
import { STAR_BONUS, type PersonalProgress } from "@/lib/progress/model";
import { Medal } from "./art";
import { MilestonePath } from "./milestone-path";
import "./medal-details.css";

const words = languages[clientLanguage()].catalog ? ["/library", "nav.library"] : ["/practice", "library.practice"];
const destinations = {
  saved: words,
  reviews: ["/practice?tab=review", "practice.review"],
  learned: ["/practice?tab=learnt", "practice.learned"],
  listened: words,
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
          <MilestonePath badge={badges[index]} />
          <strong>{t("progress.toNext", { count: target - count })}</strong>
          <span className="medal-value">{t("progress.starTotal", { count: stars, xp: stars * STAR_BONUS })}</span>
        </div>
        <ButtonLink native variant="primary" pill block href={href}>{t(label)} <ChevronRightIcon size={16} /></ButtonLink>
      </section>
    </BottomSheet>
  );
}
