import type { ConnectedSpeechMechanism } from "../catalog/connected-speech-catalog.ts";
import type { PracticeTimeBucket } from "../practice-time-groups.ts";

export type PageFilters = {
  sourceType?: "catalog" | "custom";
  mechanism?: ConnectedSpeechMechanism;
  sort?: "added_asc" | "added_desc";
  updatedFrom?: string;
  updatedBefore?: string;
};

// Find the first instant of a local date, including zones with daylight saving
// changes at midnight. Never assume that the preceding week is exactly 168 hours.
export function practiceDateRange(group: PracticeTimeBucket, timeZone: string, now = new Date()) {
  const format = new Intl.DateTimeFormat("sv-SE", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" });
  const today = Date.parse(format.format(now) + "T00:00:00Z");
  const day = 86_400_000;
  function midnight(daysAgo: number) {
    const utc = today - daysAgo * day;
    const target = new Date(utc).toISOString().slice(0, 10);
    let low = utc - day, high = utc + day;
    while (low < high) {
      const mid = Math.floor((low + high) / 2);
      if (format.format(mid) < target) low = mid + 1;
      else high = mid;
    }
    return new Date(low).toISOString();
  }
  switch (group) {
    case "today": return { updatedFrom: midnight(0) };
    case "last_7_days": return { updatedFrom: midnight(7), updatedBefore: midnight(0) };
    case "last_30_days": return { updatedFrom: midnight(30), updatedBefore: midnight(7) };
    case "earlier": return { updatedBefore: midnight(30) };
  }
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
