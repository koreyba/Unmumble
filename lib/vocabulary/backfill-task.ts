import { learningLanguage } from "@/lib/learning-context";
import { createBackfillHistory } from "./backfill-history";
import { getD1 } from "@/db";
import { DeepLError, translateToNativeLanguage } from "@/lib/deepl";
import { fillMissingTranslations } from "./backfill-translations";

const backfillHistory = createBackfillHistory();

export async function backfillTranslations(userId: string, request: Request) {
  try {
    await fillMissingTranslations(
      getD1(), userId,
      (texts, targetLanguage) => translateToNativeLanguage(texts, "", { request, targetLanguage }),
      backfillHistory(JSON.stringify([userId, learningLanguage()]), request),
    );
  } catch (error) {
    if (error instanceof DeepLError && (error.code === "plan_required" || error.code === "quota_exhausted"
      || error.code === "unsupported_language")) return;
    console.error("Phrase translation backfill failed:", error);
  }
}
