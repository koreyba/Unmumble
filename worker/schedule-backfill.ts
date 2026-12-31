import { getD1 } from "@/db";
import { DeepLError, translateEnglishToNativeLanguage } from "@/lib/deepl";
import { fillMissingTranslations } from "@/lib/vocabulary/backfill-translations";

const backfillInFlight = new Map<string, Promise<void>>();

export async function backfillTranslations(userId: string, request: Request) {
  try {
    await fillMissingTranslations(getD1(), userId, texts => translateEnglishToNativeLanguage(texts, "", { request }));
  } catch (error) {
    if (error instanceof DeepLError && (error.code === "plan_required" || error.code === "quota_exhausted"
      || error.code === "unsupported_language")) return;
    console.error("Phrase translation backfill failed:", error);
  }
}

export function scheduleBackfill(userId: string, request: Request, ctx: ExecutionContext) {
  if (backfillInFlight.has(userId)) return;
  const task = backfillTranslations(userId, request).finally(() => {
    if (backfillInFlight.get(userId) === task) backfillInFlight.delete(userId);
  });
  backfillInFlight.set(userId, task);
  ctx.waitUntil(task);
}
