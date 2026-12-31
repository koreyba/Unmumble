import type { ConnectedSpeechMechanism } from "../catalog/connected-speech-catalog.ts";
import type { PracticeTimeBucket } from "../practice-time-groups.ts";

export type PageFilters = {
  sourceType?: "catalog" | "custom";
  mechanism?: ConnectedSpeechMechanism;
  sort?: "added_asc" | "added_desc";
  updatedFrom?: string;
  updatedBefore?: string;
};

const MS_PER_DAY = 86_400_000;
const RAW_OFFSET_TIME_ZONE = /^[+\-\u2212]/u;
const MAX_CACHED_FORMATTERS = 64;
const dateFormatterCache = new Map<string, Intl.DateTimeFormat>();

export const MAX_TIME_ZONE_LENGTH = 64;
export const INVALID_TIME_ZONE_ERROR = "Use a valid IANA timeZone such as Europe/Zagreb.";

function createDateFormatter(timeZone: string) {
  const cached = dateFormatterCache.get(timeZone);
  if (cached) return cached;
  const formatter = new Intl.DateTimeFormat("sv-SE", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  });
  if (dateFormatterCache.size >= MAX_CACHED_FORMATTERS) {
    dateFormatterCache.clear();
  }
  dateFormatterCache.set(timeZone, formatter);
  return formatter;
}

/**
 * Validates an optional IANA timeZone string (defaulting `undefined` to "UTC").
 * Rejects raw length overflow before trimming and rejects fixed numeric offsets.
 */
export function parseTimeZone(
  raw: unknown,
): { ok: true; value: string } | { ok: false; error: string } {
  if (raw === undefined) return { ok: true, value: "UTC" };
  if (typeof raw !== "string" || raw.length > MAX_TIME_ZONE_LENGTH) {
    return { ok: false, error: INVALID_TIME_ZONE_ERROR };
  }
  const trimmed = raw.trim();
  if (!trimmed || RAW_OFFSET_TIME_ZONE.test(trimmed)) {
    return { ok: false, error: INVALID_TIME_ZONE_ERROR };
  }
  try {
    createDateFormatter(trimmed);
    return { ok: true, value: trimmed };
  } catch {
    return { ok: false, error: INVALID_TIME_ZONE_ERROR };
  }
}

function findLocalMidnightIso(
  format: Intl.DateTimeFormat,
  todayUtcMs: number,
  dayOffset: number,
): string {
  const utc = todayUtcMs + dayOffset * MS_PER_DAY;
  const target = new Date(utc).toISOString().slice(0, 10);
  let low = utc - MS_PER_DAY;
  let high = utc + MS_PER_DAY;
  while (low < high) {
    const mid = Math.floor((low + high) / 2);
    if (format.format(mid) < target) low = mid + 1;
    else high = mid;
  }
  return new Date(low).toISOString();
}

// Find the first instant of a local date, including zones with daylight saving
// changes at midnight. Never assume that the preceding week is exactly 168 hours.
export function practiceDateRange(group: PracticeTimeBucket, timeZone: string, now = new Date()) {
  const format = createDateFormatter(timeZone);
  const todayUtcMs = Date.parse(`${format.format(now)}T00:00:00Z`);
  switch (group) {
    case "today": return { updatedFrom: findLocalMidnightIso(format, todayUtcMs, 0) };
    case "last_7_days": return { updatedFrom: findLocalMidnightIso(format, todayUtcMs, -7), updatedBefore: findLocalMidnightIso(format, todayUtcMs, 0) };
    case "last_30_days": return { updatedFrom: findLocalMidnightIso(format, todayUtcMs, -30), updatedBefore: findLocalMidnightIso(format, todayUtcMs, -7) };
    case "earlier": return { updatedBefore: findLocalMidnightIso(format, todayUtcMs, -30) };
  }
}

/** Consecutive half-open local dates. Reuse shared midnights, including at a DST transition. */
export function localDayWindows(timeZone: string, now: Date, fromDay: number, toDay: number) {
  const format = createDateFormatter(timeZone);
  const today = Date.parse(`${format.format(now)}T00:00:00Z`);
  let startIso = findLocalMidnightIso(format, today, fromDay);
  const days = [];
  for (let day = fromDay; day <= toDay; day++) {
    const date = new Date(today + day * MS_PER_DAY).toISOString().slice(0, 10);
    const guess = Date.parse(startIso) + MS_PER_DAY;
    const endIso = format.format(guess - 1) === date && format.format(guess) > date
      ? new Date(guess).toISOString()
      : findLocalMidnightIso(format, today, day + 1);
    days.push({ day, date, startIso, endIso });
    startIso = endIso;
  }
  return days;
}

/**
 * Returns the inclusive start and exclusive end UTC ISO timestamps for the
 * local calendar day containing `now` in `timeZone`, handling DST at midnight.
 * Pass `dayOffset` for another day (1 is tomorrow).
 */
export function localDayBoundsIso(
  timeZone: string,
  now = new Date(),
  dayOffset = 0,
): { startIso: string; endIso: string } {
  const format = createDateFormatter(timeZone);
  const todayUtcMs = Date.parse(`${format.format(now)}T00:00:00Z`);
  return {
    startIso: findLocalMidnightIso(format, todayUtcMs, dayOffset),
    endIso: findLocalMidnightIso(format, todayUtcMs, dayOffset + 1),
  };
}

/** Returns the local calendar date (YYYY-MM-DD) of a UTC ISO timestamp. */
export function localDateOf(iso: string, timeZone: string): string {
  return createDateFormatter(timeZone).format(Date.parse(iso));
}

/**
 * Returns the first UTC instant (exclusive upper bound for "today") of the
 * next local calendar day in `timeZone`, handling DST changes at midnight.
 */
export function startOfNextLocalDayIso(timeZone: string, now = new Date()): string {
  return localDayBoundsIso(timeZone, now).endIso;
}

/**
 * Returns the whole local calendar-day offset from `fromMs` to `toMs`
 * (`toMs` minus `fromMs`), unaffected by DST hour shifts. Defaults to UTC.
 */
export function calendarDaysBetween(fromMs: number, toMs: number, timeZone = "UTC"): number {
  const parsed = parseTimeZone(timeZone);
  const format = createDateFormatter(parsed.ok ? parsed.value : "UTC");
  const fromDay = Date.parse(`${format.format(fromMs)}T00:00:00Z`);
  const toDay = Date.parse(`${format.format(toMs)}T00:00:00Z`);
  return Math.round((toDay - fromDay) / MS_PER_DAY);
}

export function pageFilterSql(filters: PageFilters, table: "phrases" | "p" = "phrases") {
  const clauses: string[] = [];
  const values: string[] = [];
  if (filters.sourceType) {
    clauses.push(`AND ${table}.source_type = ?`);
    values.push(filters.sourceType === "catalog" ? "preset" : "custom");
  }
  if (filters.mechanism) {
    clauses.push(`AND EXISTS (
      SELECT 1 FROM phrase_mechanisms m JOIN catalog_phrase_analysis a ON a.phrase_id = m.phrase_id
      WHERE m.phrase_id = ${table}.id AND a.active = 1 AND m.mechanism = ?
    )`);
    values.push(filters.mechanism);
  }
  if (filters.updatedFrom) {
    clauses.push("AND julianday(progress.updated_at) >= julianday(?)");
    values.push(filters.updatedFrom);
  }
  if (filters.updatedBefore) {
    clauses.push("AND julianday(progress.updated_at) < julianday(?)");
    values.push(filters.updatedBefore);
  }
  const ascending = filters.sort === "added_asc";
  return { where: clauses.join("\n"), values, direction: ascending ? "ASC" : "DESC", comparison: ascending ? ">" : "<" };
}
