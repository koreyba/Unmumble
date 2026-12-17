"use client";

import { useTranslate } from "@/app/components/interface-language";
import { ChevronRightIcon, cx } from "@/app/components/ui";

import { useWindowVirtualizer } from "@tanstack/react-virtual";
import { ReactNode, useCallback, useLayoutEffect, useRef, useState } from "react";
import {
  practiceVirtualRow,
  practiceVirtualRowCount,
  shouldVirtualizePracticeList,
} from "@/lib/practice-list";
import type { PracticeTimeBucket } from "@/lib/practice-time-groups";

// Practice phrases are list rows, so the virtual grid is a single column.
const PRACTICE_GRID_COLUMNS = 1;
const ESTIMATED_PRACTICE_ROW_HEIGHT = 74;

export type RenderedPracticeTimeGroup<T extends { id: string }> = {
  id: PracticeTimeBucket;
  label: string;
  items: readonly T[];
};

type PracticePhraseListProps<T extends { id: string }> = {
  items: readonly T[];
  renderItem: (item: T) => ReactNode;
};

type PracticePhraseGridProps<T extends { id: string }> = PracticePhraseListProps<T> & {
  groups?: readonly RenderedPracticeTimeGroup<T>[];
  collapsedBuckets?: ReadonlySet<PracticeTimeBucket>;
  onToggleBucket?: (bucket: PracticeTimeBucket) => void;
  dragOriginBucket?: PracticeTimeBucket;
  dropTargetBucket?: PracticeTimeBucket;
  pulseBucketId?: PracticeTimeBucket | null;
};

function VirtualizedPracticePhraseGrid<T extends { id: string }>({
  items,
  renderItem,
}: PracticePhraseListProps<T>) {
  const t = useTranslate();
  const listRef = useRef<HTMLDivElement>(null);
  const [scrollMargin, setScrollMargin] = useState(0);
  const rowCount = practiceVirtualRowCount(items.length, PRACTICE_GRID_COLUMNS);
  const getRowKey = useCallback((rowIndex: number) => (
    practiceVirtualRow(items, rowIndex, PRACTICE_GRID_COLUMNS)
      .map((item) => item.id)
      .join(":")
  ), [items]);
  const virtualizer = useWindowVirtualizer<HTMLDivElement>({
    count: rowCount,
    estimateSize: () => ESTIMATED_PRACTICE_ROW_HEIGHT,
    getItemKey: getRowKey,
    overscan: 3,
    scrollMargin,
    useFlushSync: false,
  });

  useLayoutEffect(() => {
    const measureListOffset = () => {
      const list = listRef.current;
      if (!list) return;
      const nextMargin = list.getBoundingClientRect().top + window.scrollY;
      setScrollMargin((currentMargin) => Math.abs(currentMargin - nextMargin) < 1
        ? currentMargin
        : nextMargin);
    };

    measureListOffset();
    window.addEventListener("resize", measureListOffset);
    const observer = typeof ResizeObserver === "undefined"
      ? null
      : new ResizeObserver(measureListOffset);
    if (listRef.current?.parentElement) observer?.observe(listRef.current.parentElement);

    return () => {
      window.removeEventListener("resize", measureListOffset);
      observer?.disconnect();
    };
  }, [items.length]);

  useLayoutEffect(() => {
    virtualizer.measure();
  }, [items, scrollMargin, virtualizer]);

  const virtualRows = virtualizer.getVirtualItems();
  const renderedCount = virtualRows.reduce((count, row) => (
    count + practiceVirtualRow(items, row.index, PRACTICE_GRID_COLUMNS).length
  ), 0);

  return (
    <div
      aria-label={t("practice.count", { count: items.length })}
      className="practice-virtual-list"
      data-rendered-count={renderedCount}
      data-total-count={items.length}
      data-virtualized="true"
      ref={listRef}
      style={{ height: `${virtualizer.getTotalSize()}px` }}
    >
      {virtualRows.map((virtualRow) => (
        <div
          className="practice-virtual-row"
          data-index={virtualRow.index}
          key={virtualRow.key}
          ref={virtualizer.measureElement}
          style={{
            transform: `translateY(${virtualRow.start - virtualizer.options.scrollMargin}px)`,
          }}
        >
          {practiceVirtualRow(items, virtualRow.index, PRACTICE_GRID_COLUMNS).map((item) => (
            <div className="practice-virtual-cell" key={item.id}>{renderItem(item)}</div>
          ))}
        </div>
      ))}
    </div>
  );
}

function PracticePhraseList<T extends { id: string }>({
  items,
  renderItem,
}: PracticePhraseListProps<T>) {
  if (!shouldVirtualizePracticeList(items.length)) {
    return <div className="phrase-grid" data-virtualized="false">{items.map(renderItem)}</div>;
  }

  return <VirtualizedPracticePhraseGrid items={items} renderItem={renderItem} />;
}

export function PracticePhraseGrid<T extends { id: string }>({
  items,
  renderItem,
  groups,
  collapsedBuckets,
  onToggleBucket,
  dragOriginBucket,
  dropTargetBucket,
  pulseBucketId,
}: PracticePhraseGridProps<T>) {
  if (!groups || groups.length === 0) {
    return <PracticePhraseList items={items} renderItem={renderItem} />;
  }

  return (
    <div className="practice-time-groups">
      {groups.map((group) => {
        const collapsed = Boolean(collapsedBuckets?.has(group.id));
        const isOrigin = dragOriginBucket === group.id;
        const isDropTarget = dropTargetBucket === group.id;
        const isPulsing = pulseBucketId === group.id;
        return (
          <section
            className={cx(
              "practice-time-group",
              collapsed && "is-collapsed",
              isOrigin && "is-drag-origin",
              isDropTarget && "is-drop-target",
              isPulsing && "is-count-pulsing",
            )}
            data-drop-target={isDropTarget || undefined}
            data-practice-bucket={isOrigin ? undefined : group.id}
            data-practice-group={group.id}
            key={group.id}
          >
            <h2 className="practice-time-group__heading">
              <button
                aria-expanded={!collapsed}
                className="practice-time-group__toggle"
                onClick={() => onToggleBucket?.(group.id)}
                type="button"
              >
                <span aria-hidden="true" className="practice-time-group__chevron">
                  <ChevronRightIcon size={15} />
                </span>
                <span className="practice-time-group__title">{group.label}</span>
                <span className="practice-time-group__count">{group.items.length}</span>
              </button>
            </h2>
            {!collapsed && (
              <div className="practice-time-group__list">
                <PracticePhraseList items={group.items} renderItem={renderItem} />
              </div>
            )}
          </section>
        );
      })}
    </div>
  );
}
