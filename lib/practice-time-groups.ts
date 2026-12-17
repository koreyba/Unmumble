export const PRACTICE_TIME_BUCKETS = [
  "today",
  "last_7_days",
  "last_30_days",
  "earlier",
] as const;

export type PracticeTimeBucket = (typeof PRACTICE_TIME_BUCKETS)[number];

export type PracticeTimestampedItem = {
  created_at?: string;
  updated_at?: string;
};

export type PracticeTimeGroup<T> = {
  id: PracticeTimeBucket;
  labelKey: string;
  items: T[];
};

const PRACTICE_TIME_BUCKET_LABELS: Record<PracticeTimeBucket, string> = {
  today: "practice.time.today",
  last_7_days: "practice.time.last7Days",
  last_30_days: "practice.time.last30Days",
  earlier: "practice.time.earlier",
};

const ONE_MINUTE_MS = 60_000;
const ONE_SECOND_MS = 1_000;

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
 * Computes a valid ISO timestamp guaranteed to fall inside `bucket` and sit near
 * the top of that bucket when sorted newest-first.
 */
export function timestampForPracticeTimeBucket(
  bucket: PracticeTimeBucket,
  now = new Date(),
  existingInBucket: readonly PracticeTimestampedItem[] = [],
): string {
  if (bucket === "today") {
    return now.toISOString();
  }

  const startOfToday = localMidnightMs(now, 0);
  const startOf7Days = localMidnightMs(now, 7);
  const startOf30Days = localMidnightMs(now, 30);

  let lowerBound: number;
  let upperBound: number;
  if (bucket === "last_7_days") {
    lowerBound = startOf7Days + ONE_MINUTE_MS;
    upperBound = startOfToday - ONE_SECOND_MS;
  } else if (bucket === "last_30_days") {
    lowerBound = startOf30Days + ONE_MINUTE_MS;
    upperBound = startOf7Days - ONE_SECOND_MS;
  } else {
    lowerBound = 0;
    upperBound = startOf30Days - ONE_SECOND_MS;
  }

  const defaultTime = upperBound - ONE_MINUTE_MS;
  let latestInBucket = Number.NEGATIVE_INFINITY;
  for (const item of existingInBucket) {
    const ms = practiceItemTimestampMs(item);
    if (Number.isFinite(ms) && ms >= lowerBound && ms <= upperBound && ms > latestInBucket) {
      latestInBucket = ms;
    }
  }

  const candidate = Number.isFinite(latestInBucket)
    ? Math.min(upperBound, latestInBucket + ONE_SECOND_MS)
    : Math.max(lowerBound, defaultTime);

  return new Date(Math.min(upperBound, Math.max(lowerBound, candidate))).toISOString();
}

export function groupPracticePhrasesByTime<T extends PracticeTimestampedItem>(
  phrases: readonly T[],
  sort: "added_desc" | "added_asc" | "alpha_asc" | "alpha_desc" | "recommended",
  now = new Date(),
): { grouped: boolean; groups: PracticeTimeGroup<T>[] } {
  if (sort !== "added_desc" && sort !== "added_asc") {
    return { grouped: false, groups: [] };
  }

  const order: readonly PracticeTimeBucket[] = sort === "added_asc"
    ? [...PRACTICE_TIME_BUCKETS].reverse()
    : PRACTICE_TIME_BUCKETS;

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
