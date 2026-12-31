import { claimProgressAwards } from "./award-claims.ts";
import { buildProgress, type ProgressResponse } from "./model.ts";
import { progressSnapshot } from "./progress-snapshot.ts";
import { isSharedDemo, type ProgressChange } from "./settings.ts";

export { awardsQuery } from "./award-claims.ts";
export { chatVocabulary, chatWindow } from "./chat-window.ts";
export { isSharedDemo, type ProgressChange } from "./settings.ts";

export async function getProgress(
  db: D1Database,
  userId: string,
  timeZone: string,
  now: Date,
  change?: ProgressChange,
): Promise<ProgressResponse> {
  const { createdAt, history, goal, activity, earned, league } = await progressSnapshot(db, userId, timeZone, now, change);
  const personal = buildProgress(history, now, timeZone, goal, activity);
  const readOnly = isSharedDemo(userId);
  let newStars: ProgressResponse["newStars"];
  if (change && "claim" in change && !readOnly && typeof createdAt === "string") {
    newStars = await claimProgressAwards(db, userId, createdAt, personal, earned, now, timeZone);
  }
  return {
    personal,
    ...(newStars ? { newStars } : {}),
    league,
    ...(readOnly ? { readOnly: true } : {}),
  };
}
