import { MIN_PRACTICE_TIMESTAMP_MS } from "../practice-time-groups.ts";

export const practiceStatuses = new Set(["pick", "to_learn", "learning_now", "learnt"]);

export function cleanText(value: unknown) {
  return typeof value === "string" ? value.trim().replace(/\s+/g, " ") : "";
}

export function parseClientUpdatedAt(value: unknown, nowMs: number): string | null {
  if (typeof value !== "string") return null;
  const parsedMs = Date.parse(value);
  if (!Number.isFinite(parsedMs) || parsedMs < MIN_PRACTICE_TIMESTAMP_MS || parsedMs > nowMs + 5 * 60_000) {
    return null;
  }
  return new Date(Math.min(parsedMs, nowMs)).toISOString();
}
