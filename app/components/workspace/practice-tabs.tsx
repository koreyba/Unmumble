import { useTranslate } from "@/app/components/interface-language";
import { ChipButton, cx } from "@/app/components/ui";
import {
  PRACTICE_TIME_BUCKETS,
  practiceTimeBucketLabelKey,
  type PracticeTimeBucket,
} from "@/lib/practice-time-groups";
import { practiceTabs, type PhraseStatus } from "./model";

type TabId = Exclude<PhraseStatus, "pick">;

export type BucketDropBarProps = {
  originBucket: PracticeTimeBucket;
  dropTarget?: PracticeTimeBucket;
  reverse?: boolean;
};

function BucketDropBar({ originBucket, dropTarget, reverse }: Readonly<BucketDropBarProps>) {
  const t = useTranslate();
  const buckets = reverse ? [...PRACTICE_TIME_BUCKETS].reverse() : PRACTICE_TIME_BUCKETS;
  return (
    <div aria-label={t("practice.time.dropHint")} className="practice-bucket-dropbar" role="group">
      {buckets.map((bucket) => {
        const isOrigin = bucket === originBucket;
        const isTarget = bucket === dropTarget;
        return (
          <span
            aria-disabled={isOrigin || undefined}
            className={cx(
              "practice-bucket-dropbar__item",
              isOrigin && "is-origin",
              isTarget && "is-target",
            )}
            data-drop-target={isTarget || undefined}
            data-practice-bucket-dock={isOrigin ? undefined : bucket}
            key={bucket}
          >
            {t(practiceTimeBucketLabelKey(bucket))}
          </span>
        );
      })}
    </div>
  );
}

/**
 * The minimal view uses one tab strip at every width. The default workspace
 * switches between desktop cards and mobile chips.
 */
export function PracticeTabs({
  active,
  counts,
  pulseId,
  dropTarget,
  bucketDropBar,
  focus,
  onChange,
}: Readonly<{
  active: PhraseStatus | null;
  counts: Record<PhraseStatus, number>;
  pulseId: string | null;
  dropTarget?: TabId;
  bucketDropBar?: BucketDropBarProps;
  focus?: boolean;
  onChange: (tab: TabId) => void;
}>) {
  const t = useTranslate();
  const dropProps = (id: TabId) => ({
    disabled: active === null,
    "data-practice-tab": id,
    "data-drop-target": dropTarget === id || undefined,
  });
  if (focus) {
    const hasPhrases = practiceTabs.some(({ id }) => counts[id] > 0);
    return (
      <div className="practice-queues-sticky">
        <div aria-label={t("practice.tabs")} className="library-formats practice-queues" role="tablist">
          {practiceTabs.map((tab, index) => (
            <button
              {...dropProps(tab.id)}
              aria-selected={active === tab.id}
              className={cx(pulseId === tab.id && "is-pulsing")}
              key={tab.id}
              onClick={() => {
                onChange(tab.id);
                window.scrollTo(0, 0);
              }}
              onKeyDown={(event) => {
                const step = event.key === "ArrowRight" ? 1 : event.key === "ArrowLeft" ? -1 : 0;
                if (!step) return;
                event.preventDefault();
                const nextIndex = (index + step + practiceTabs.length) % practiceTabs.length;
                const next = event.currentTarget.parentElement?.querySelectorAll("button")[nextIndex];
                next?.focus();
                next?.click();
              }}
              role="tab"
              tabIndex={active === tab.id ? 0 : -1}
              type="button"
            >
              {t(tab.label)}
              {hasPhrases && <span className="library-format-count">{counts[tab.id]}</span>}
            </button>
          ))}
        </div>
        {bucketDropBar && <BucketDropBar {...bucketDropBar} />}
      </div>
    );
  }
  return (
    <div className="practice-queues-sticky practice-queues-sticky--classic">
      <div aria-label={t("practice.tabs")} className="practice-chips mobile-only" role="tablist">
        {practiceTabs.map((tab) => (
          <ChipButton
            {...dropProps(tab.id)}
            active={active === tab.id}
            className={cx(pulseId === tab.id && "is-pulsing")}
            count={counts[tab.id] || 0}
            key={tab.id}
            onClick={() => onChange(tab.id)}
            role="tab"
          >
            {t(tab.label)}
          </ChipButton>
        ))}
      </div>

      <div aria-label={t("practice.tabs")} className="practice-tabs desktop-only" role="tablist">
        {practiceTabs.map((tab) => (
          <button
            {...dropProps(tab.id)}
            aria-selected={active === tab.id}
            className={cx("practice-tab", active === tab.id && "is-active", pulseId === tab.id && "is-pulsing")}
            key={tab.id}
            onClick={() => onChange(tab.id)}
            role="tab"
            type="button"
          >
            <span className="practice-tab__labels">
              <b>{t(tab.label)}</b>
              <small>{t(tab.hint)}</small>
            </span>
            <strong className="practice-tab__count">{counts[tab.id] || 0}</strong>
          </button>
        ))}
      </div>
      {bucketDropBar && <BucketDropBar {...bucketDropBar} />}
    </div>
  );
}
