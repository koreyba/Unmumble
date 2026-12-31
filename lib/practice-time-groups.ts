export const PRACTICE_TIME_BUCKETS = [
  "today",
  "last_7_days",
  "last_30_days",
  "earlier",
] as const;

export type PracticeTimeBucket = (typeof PRACTICE_TIME_BUCKETS)[number];

export type PracticeTimestampedItem = {
  id?: string;
  created_at?: string;
  updated_at?: string;
};

export type PracticeTimeGroup<T> = {
  id: PracticeTimeBucket;
  labelKey: string;
  items: T[];
};

export type PracticeTimeReorderUpdate = {
  id: string;
  updated_at: string;
};

const PRACTICE_TIME_BUCKET_LABELS: Record<PracticeTimeBucket, string> = {
  today: "practice.time.today",
  last_7_days: "practice.time.last7Days",
  last_30_days: "practice.time.last30Days",
  earlier: "practice.time.earlier",
};

const ONE_MINUTE_MS = 60_000;
export const MIN_PRACTICE_TIMESTAMP_MS = Date.UTC(2000, 0, 1);

export function practiceTimeBucketsForSort(
  sort: "added_desc" | "added_asc",
): readonly PracticeTimeBucket[] {
  return sort === "added_asc" ? [...PRACTICE_TIME_BUCKETS].reverse() : PRACTICE_TIME_BUCKETS;
}

export function practiceTimeBucketLabelKey(bucket: PracticeTimeBucket): string {
  return PRACTICE_TIME_BUCKET_LABELS[bucket];
}

export function isPracticeTimeBucket(value: unknown): value is PracticeTimeBucket {
  return typeof value === "string"
    && (PRACTICE_TIME_BUCKETS as readonly string[]).includes(value);
}

function localMidnightMs(now: Date, daysAgo = 0): number {
  return new Date(now.getFullYear(), now.getMonth(), now.getDate() - daysAgo).getTime();
}

export function practiceItemTimestampMs(item: PracticeTimestampedItem): number {
  const raw = item.updated_at || item.created_at || "";
  const parsed = Date.parse(raw);
  return Number.isFinite(parsed) ? parsed : Number.NaN;
}

/**
 * Returns the exact inclusive [minMs, maxMs] interval for a time bucket so any
 * timestamp inside it classifies into `bucket` and stays valid for storage.
 */
export function practiceTimeBucketBounds(
  bucket: PracticeTimeBucket,
  now = new Date(),
): { minMs: number; maxMs: number } {
  const startOfToday = localMidnightMs(now, 0);
  const startOf7Days = localMidnightMs(now, 7);
  const startOf30Days = localMidnightMs(now, 30);

  if (bucket === "today") {
    return { minMs: startOfToday, maxMs: Math.max(startOfToday, now.getTime()) };
  }
  if (bucket === "last_7_days") {
    return { minMs: startOf7Days, maxMs: startOfToday - 1 };
  }
  if (bucket === "last_30_days") {
    return { minMs: startOf30Days, maxMs: startOf7Days - 1 };
  }
  return { minMs: MIN_PRACTICE_TIMESTAMP_MS, maxMs: startOf30Days - 1 };
}

/**
 * Classifies a Practice phrase into one of four local-calendar time buckets:
 * Today, Last 7 days, Last 30 days, or Earlier.
 */
export function practiceTimeBucket(
  item: PracticeTimestampedItem | string,
  now = new Date(),
): PracticeTimeBucket {
  const ms = typeof item === "string" ? Date.parse(item) : practiceItemTimestampMs(item);
  if (!Number.isFinite(ms)) return "earlier";
  const startOfToday = localMidnightMs(now, 0);
  if (ms >= startOfToday) return "today";
  const startOf7Days = localMidnightMs(now, 7);
  if (ms >= startOf7Days) return "last_7_days";
  const startOf30Days = localMidnightMs(now, 30);
  if (ms >= startOf30Days) return "last_30_days";
  return "earlier";
}

/**
 * Plans the minimal timestamp update(s) needed to place `draggedId` at
 * `insertIndex` (0..siblings.length) inside `bucket` under `sort`.
 *
 * - Strictly keeps every resulting timestamp inside `bucket`'s bounds so
 *   reordering inside a bucket can never push a phrase into another bucket.
 * - Uses exact midpoint between neighbors (1 update) in the normal case.
 * - Automatically rebalances colliding or missing timestamps inside the bucket
 *   only when no integer millisecond fits strictly between the neighbors.
 * - Returns `[]` when the phrase is already at the target position.
 */
export function planPracticeTimeReorder<T extends PracticeTimestampedItem & { id: string }>(
  bucket: PracticeTimeBucket,
  bucketItems: readonly T[],
  draggedId: string,
  insertIndex: number,
  sort: "added_desc" | "added_asc",
  now = new Date(),
): PracticeTimeReorderUpdate[] {
  const currentIndex = bucketItems.findIndex((item) => item.id === draggedId);
  const siblings = bucketItems.filter((item) => item.id !== draggedId);
  const targetIndex = Math.max(0, Math.min(siblings.length, insertIndex));

  if (currentIndex !== -1 && currentIndex === targetIndex) {
    return [];
  }

  const { minMs, maxMs } = practiceTimeBucketBounds(bucket, now);
  const above = siblings[targetIndex - 1];
  const below = siblings[targetIndex];
  const newerNeighbor = sort === "added_desc" ? above : below;
  const olderNeighbor = sort === "added_desc" ? below : above;

  let canFitSingle = true;
  let upperBound = maxMs;
  let lowerBound = minMs;

  if (newerNeighbor) {
    const nMs = practiceItemTimestampMs(newerNeighbor);
    if (!Number.isFinite(nMs) || nMs <= minMs) {
      canFitSingle = false;
    } else {
      upperBound = Math.min(maxMs, nMs - 1);
    }
  }

  if (olderNeighbor) {
    const oMs = practiceItemTimestampMs(olderNeighbor);
    if (Number.isFinite(oMs)) {
      if (oMs >= maxMs) {
        canFitSingle = false;
      } else {
        lowerBound = Math.max(minMs, oMs + 1);
      }
    }
  }

  if (canFitSingle && lowerBound <= upperBound) {
    let chosen: number;
    if (newerNeighbor && olderNeighbor) {
      chosen = lowerBound + Math.floor((upperBound - lowerBound) / 2);
    } else if (siblings.length === 0) {
      chosen = bucket === "today" ? upperBound : Math.max(lowerBound, upperBound - ONE_MINUTE_MS);
    } else if (olderNeighbor) {
      chosen = bucket === "today"
        ? upperBound
        : Math.min(upperBound, lowerBound + Math.min(ONE_MINUTE_MS, Math.floor((upperBound - lowerBound) / 2)));
    } else {
      chosen = Math.max(lowerBound, upperBound - Math.min(ONE_MINUTE_MS, Math.floor((upperBound - lowerBound) / 2)));
    }
    return [{ id: draggedId, updated_at: new Date(chosen).toISOString() }];
  }

  const ordered: (PracticeTimestampedItem & { id: string })[] = [...siblings];
  ordered.splice(targetIndex, 0, { id: draggedId });
  if (sort === "added_asc") ordered.reverse();
  return rebalanceCollision(ordered, draggedId, minMs, maxMs, bucket === "today");
}

// Grow a window around the collision only until its neighbours leave room.
// All-equal and legacy untimed groups can still require the whole bucket.
function rebalanceCollision(
  ordered: (PracticeTimestampedItem & { id: string })[],
  draggedId: string,
  minMs: number,
  maxMs: number,
  today: boolean,
): PracticeTimeReorderUpdate[] {
  let start = ordered.findIndex(item => item.id === draggedId);
  let end = start;
  let upper = maxMs;
  let lower = minMs;
  while (start > 0 || end < ordered.length - 1) {
    start = Math.max(0, start - 1);
    end = Math.min(ordered.length - 1, end + 1);
    upper = start === 0 ? maxMs : Math.min(maxMs, practiceItemTimestampMs(ordered[start - 1]) - 1);
    lower = end === ordered.length - 1 ? minMs : Math.max(minMs, practiceItemTimestampMs(ordered[end + 1]) + 1);
    if (upper - lower >= end - start) break;
  }
  const gap = Math.max(1, Math.min(ONE_MINUTE_MS, Math.floor((upper - lower) / (end - start + 2))));
  const topMs = today ? upper : Math.max(lower + gap * (end - start), upper - gap);
  const updates: PracticeTimeReorderUpdate[] = [];
  for (let i = start; i <= end; i++) {
    const item = ordered[i];
    const next = new Date(Math.max(lower, topMs - (i - start) * gap)).toISOString();
    if (item.id === draggedId || item.updated_at !== next) updates.push({ id: item.id, updated_at: next });
  }
  return updates;
}

/**
 * Convenience helper for dropping a phrase onto a bucket header/dock (top of
 * that bucket in `added_desc`, or bottom in `added_asc`).
 */
export function timestampForPracticeTimeBucket(
  bucket: PracticeTimeBucket,
  now = new Date(),
  existingInBucket: readonly PracticeTimestampedItem[] = [],
): string {
  const items = existingInBucket.map((item, index) => ({
    ...item,
    id: item.id || `__existing-${index}`,
  }));
  const updates = planPracticeTimeReorder(bucket, items, "__moved", 0, "added_desc", now);
  return updates.find((item) => item.id === "__moved")?.updated_at
    ?? new Date(practiceTimeBucketBounds(bucket, now).maxMs).toISOString();
}

export function groupPracticePhrasesByTime<T extends PracticeTimestampedItem>(
  phrases: readonly T[],
  sort: "added_desc" | "added_asc" | "alpha_asc" | "alpha_desc" | "recommended",
  now = new Date(),
): { grouped: boolean; groups: PracticeTimeGroup<T>[] } {
  if (sort !== "added_desc" && sort !== "added_asc") {
    return { grouped: false, groups: [] };
  }

  const order = practiceTimeBucketsForSort(sort);

  const byBucket = new Map<PracticeTimeBucket, T[]>();
  for (const bucket of order) byBucket.set(bucket, []);
  for (const phrase of phrases) {
    byBucket.get(practiceTimeBucket(phrase, now))!.push(phrase);
  }

  const groups: PracticeTimeGroup<T>[] = [];
  for (const bucket of order) {
    const items = byBucket.get(bucket)!;
    if (items.length > 0) {
      groups.push({
        id: bucket,
        labelKey: practiceTimeBucketLabelKey(bucket),
        items,
      });
    }
  }

  // Silence threshold: keep the list flat when everything falls in one period.
  return { grouped: groups.length >= 2, groups };
}
