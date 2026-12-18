import { getAuthenticatedUser, unauthorizedResponse } from "@/lib/auth";
import { cleanTranslationText, DeepLError, translateEnglishToNativeLanguage } from "@/lib/deepl";

export const dynamic = "force-dynamic";

const TARGET_LANG_PATTERN = /^[A-Za-z]{2,3}(?:-[A-Za-z]{2,4})?$/;

function cleanText(value: unknown) {
  return cleanTranslationText(value);
}

function cleanTargetLanguage(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  if (!trimmed || !TARGET_LANG_PATTERN.test(trimmed)) return undefined;
  return trimmed.toUpperCase();
}

export async function POST(request: Request) {

  try {
    const siteUrl = new URL(request.url);
    const origin = request.headers.get("origin");
    if (origin && new URL(origin).host !== siteUrl.host) {
      if (!origin.startsWith("chrome-extension://")) {
        return Response.json({ error: "Cross-site translation is not allowed." }, { status: 403 });
      }
      if (!getAuthenticatedUser(request)) {
        return unauthorizedResponse();
      }
    }

    const payload = (await request.json()) as {
      text?: unknown;
      context?: unknown;
      targetLang?: unknown;
    };
    const text = cleanText(payload.text);
    const context = cleanText(payload.context).slice(0, 1_000);
    const targetLanguage = cleanTargetLanguage(payload.targetLang);
    if (!text) return Response.json({ error: "Select a word or phrase." }, { status: 400 });
    if (text.length > 500) return Response.json({ error: "Select no more than 500 characters to translate." }, { status: 400 });

    const [translation] = await translateEnglishToNativeLanguage(
      [text],
      context && context !== text ? context : "",
      { request, ...(targetLanguage ? { targetLanguage } : {}) },
    );

    return Response.json({ translation });
  } catch (error) {
    console.error("Translation route failed:", error);
    if (error instanceof DeepLError) {
      const status = error.code === "not_configured" ? 503 : 502;
      const message = error.code === "not_configured"
        ? error.message
        : "Could not get the translation. Try again.";
      return Response.json({ error: message }, { status });
    }
    return Response.json({ error: "Could not get the translation. Try again." }, { status: 500 });
  }
}
