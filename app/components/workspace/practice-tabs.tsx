import { useTranslate } from "@/app/components/interface-language";
import { ChipButton, cx } from "@/app/components/ui";
import {
  practiceTimeBucketLabelKey,
  practiceTimeBucketsForSort,
  type PracticeTimeBucket,
} from "@/lib/practice-time-groups";
import { practiceTabs, reviewTab, type PhraseStatus, type PracticeTabId } from "./model";

type DropTabId = Exclude<PhraseStatus, "pick">;

export type BucketDropBarProps = {
  originBucket: PracticeTimeBucket;
  dropTarget?: PracticeTimeBucket;
  reverse?: boolean;
};

function BucketDropBar({ originBucket, dropTarget, reverse }: Readonly<BucketDropBarProps>) {
  const t = useTranslate();
  const buckets = practiceTimeBucketsForSort(reverse ? "added_asc" : "added_desc");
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
  reviewCount,
  pulseId,
  dropTarget,
  bucketDropBar,
  focus,
  onChange,
}: Readonly<{
  active: PhraseStatus | "review" | null;
  counts: Record<PhraseStatus, number>;
  reviewCount?: number | null;
  pulseId: string | null;
  dropTarget?: DropTabId;
  bucketDropBar?: BucketDropBarProps;
  focus?: boolean;
  onChange: (tab: PracticeTabId) => void;
}>) {
  const t = useTranslate();
  const tabs: Array<{ id: PracticeTabId; label: string; hint: string; droppable: boolean }> = [
    ...practiceTabs.map((tab) => ({ ...tab, droppable: true })),
    { ...reviewTab, droppable: false },
  ];
  const countFor = (id: PracticeTabId) => (id === "review" ? (reviewCount ?? 0) : (counts[id] || 0));
  const showCountFor = (id: PracticeTabId, hasManualPhrases: boolean) =>
    id === "review" ? reviewCount != null : hasManualPhrases;
  const dropProps = (id: PracticeTabId, droppable: boolean) => ({
    disabled: active === null,
    ...(droppable ? {
      "data-practice-tab": id,
      "data-drop-target": dropTarget === id || undefined,
    } : {}),
  });
  if (focus) {
    const hasPhrases = practiceTabs.some(({ id }) => counts[id] > 0);
    return (
      <div className="practice-queues-sticky">
        <div aria-label={t("practice.tabs")} className="library-formats practice-queues" role="tablist">
          {tabs.map((tab, index) => (
            <button
              {...dropProps(tab.id, tab.droppable)}
              data-review-tab={tab.id === "review" || undefined}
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
                const nextIndex = (index + step + tabs.length) % tabs.length;
                const next = event.currentTarget.parentElement?.querySelectorAll("button")[nextIndex];
                next?.focus();
                next?.click();
              }}
              role="tab"
              tabIndex={active === tab.id ? 0 : -1}
              type="button"
            >
              {t(tab.label)}
              {showCountFor(tab.id, hasPhrases) && <span className="library-format-count">{countFor(tab.id)}</span>}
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
        {tabs.map((tab) => (
          <ChipButton
            {...dropProps(tab.id, tab.droppable)}
            active={active === tab.id}
            className={cx(pulseId === tab.id && "is-pulsing")}
            count={tab.id === "review" && reviewCount == null ? undefined : countFor(tab.id)}
            key={tab.id}
            onClick={() => onChange(tab.id)}
            role="tab"
          >
            {t(tab.label)}
          </ChipButton>
        ))}
      </div>

      <div aria-label={t("practice.tabs")} className="practice-tabs desktop-only" role="tablist">
        {tabs.map((tab) => (
          <button
            {...dropProps(tab.id, tab.droppable)}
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
            <strong className="practice-tab__count">
              {tab.id === "review" && reviewCount == null ? "—" : countFor(tab.id)}
            </strong>
          </button>
        ))}
      </div>
      {bucketDropBar && <BucketDropBar {...bucketDropBar} />}
    </div>
  );
}
