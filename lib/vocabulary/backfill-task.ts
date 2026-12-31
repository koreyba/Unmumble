import { createBackfillHistory } from "./backfill-history";
import { getD1 } from "@/db";
import { DeepLError, translateEnglishToNativeLanguage } from "@/lib/deepl";
import { fillMissingTranslations } from "./backfill-translations";

const backfillHistory = createBackfillHistory();

export async function backfillTranslations(userId: string, request: Request) {
  try {
    await fillMissingTranslations(
      getD1(), userId,
      (texts, targetLanguage) => translateEnglishToNativeLanguage(texts, "", { request, targetLanguage }),
      backfillHistory(userId, request),
    );
  } catch (error) {
    if (error instanceof DeepLError && (error.code === "plan_required" || error.code === "quota_exhausted"
      || error.code === "unsupported_language")) return;
    console.error("Phrase translation backfill failed:", error);
  }
}
