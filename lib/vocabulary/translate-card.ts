import { DeepLError, translateEnglishToNativeLanguage } from "@/lib/deepl";

export async function optionalTranslationForPhrase(text: string, existing = "", request?: Request) {
  if (existing) return { text: existing, pending: false };
  try {
    const [translation] = await translateEnglishToNativeLanguage([text], "", { request });
    return { text: translation, pending: false };
  } catch (error) {
    if (!(error instanceof DeepLError)) throw error;
    console.warn("Translation unavailable; continuing without it:", error.message);
    return { text: existing, pending: true };
  }
}
