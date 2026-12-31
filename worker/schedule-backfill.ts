import { backfillTranslations } from "@/lib/vocabulary/backfill-task";

const backfillInFlight = new Map<string, Promise<void>>();

export function scheduleBackfill(userId: string, request: Request, ctx: ExecutionContext) {
  if (backfillInFlight.has(userId)) return;
  const task = backfillTranslations(userId, request).finally(() => {
    if (backfillInFlight.get(userId) === task) backfillInFlight.delete(userId);
  });
  backfillInFlight.set(userId, task);
  ctx.waitUntil(task);
}
