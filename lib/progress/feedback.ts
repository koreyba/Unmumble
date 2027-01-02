import { languageKey, clientLanguage } from "../learning-language.ts";
import type { PersonalProgress } from "./model.ts";

export function progressViewKey(accountId: string, language = clientLanguage()) {
  return languageKey("unmumble.progressView.v1:" + encodeURIComponent(accountId), language);
}

export type Feedback = { from?: number; newDay?: boolean };

// A display cursor only. Ratings, targets and earned rewards always come from the server.
export function markProgressViewed(
  accountId: string,
  personal: PersonalProgress,
  storage: Pick<Storage, "getItem" | "setItem">,
): Feedback {
  const { date, points } = personal.week[6];
  const key = progressViewKey(accountId);
  const stored = storage.getItem(key);
  const [day, value, practiced] = stored?.split("|") ?? [];
  const previous = day === date ? Number(value) : 0;
  const current = [date, points, personal.practicedToday ? 1 : 0].join("|");
  if (current !== stored) storage.setItem(key, current);
  return {
    from: Number.isSafeInteger(previous) && previous >= 0 && points > previous ? previous : undefined,
    newDay: personal.practicedToday && (day !== date || practiced !== "1"),
  };
}
