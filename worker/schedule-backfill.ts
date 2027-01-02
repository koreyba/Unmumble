import { learningLanguage } from "@/lib/learning-context";
import { backfillTranslations } from "@/lib/vocabulary/backfill-task";

const backfillInFlight = new Map<string, Promise<void>>();

export function scheduleBackfill(userId: string, request: Request, ctx: ExecutionContext) {
  const key = JSON.stringify([userId, learningLanguage()]);
  if (backfillInFlight.has(key)) return;
  const task = backfillTranslations(userId, request).finally(() => {
    if (backfillInFlight.get(key) === task) backfillInFlight.delete(key);
  });
  backfillInFlight.set(key, task);
  ctx.waitUntil(task);
}
