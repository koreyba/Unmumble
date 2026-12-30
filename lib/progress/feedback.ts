import type { PersonalProgress } from "./model.ts";

export function progressViewKey(accountId: string) {
  return "unmumble.progressView.v1:" + encodeURIComponent(accountId);
}

export type Feedback = { from?: number; newVisit?: boolean };

// A display cursor only. Ratings, targets and earned rewards always come from the server.
export function markProgressViewed(
  accountId: string,
  personal: PersonalProgress,
  storage: Pick<Storage, "getItem" | "setItem">,
): Feedback {
  const { date, points } = personal.week[6];
  const key = progressViewKey(accountId);
  const stored = storage.getItem(key);
  const [day, value, visit] = stored?.split("|") ?? [];
  const previous = day === date ? Number(value) : 0;
  const seen = day === date && visit === "1";
  const current = [date, points, personal.visitedToday ? 1 : 0].join("|");
  if (current !== stored) storage.setItem(key, current);
  return {
    from: Number.isSafeInteger(previous) && previous >= 0 && points > previous ? previous : undefined,
    newVisit: personal.visitedToday && !seen,
  };
}
