import { getAuthenticatedUser, unauthorizedResponse } from "@/lib/auth";
import { cleanTranslationText, DeepLError, translateEnglishToNativeLanguage } from "@/lib/deepl";

export const dynamic = "force-dynamic";

const CHROME_EXTENSION_ORIGIN = /^chrome-extension:\/\/[a-p]{32}$/;
const TARGET_LANG_PATTERN = /^[A-Za-z]{2,3}(?:-[A-Za-z]{2,4})?$/;

function translationAccess(request: Request) {
  const origin = request.headers.get("origin");
  if (!origin || origin === new URL(request.url).origin) return "web";
  if (!CHROME_EXTENSION_ORIGIN.test(origin)) {
    return Response.json({ error: "Cross-site translation is not allowed." }, { status: 403 });
  }
  return getAuthenticatedUser(request) ? "extension" : unauthorizedResponse();
}

function cleanTargetLanguage(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  if (!trimmed || !TARGET_LANG_PATTERN.test(trimmed)) return undefined;
  return trimmed.toUpperCase();
}

export async function POST(request: Request) {
  try {
    const access = translationAccess(request);
    if (access instanceof Response) return access;

    const payload = (await request.json()) as {
      text?: unknown;
      context?: unknown;
      targetLang?: unknown;
    };
    const text = cleanTranslationText(payload.text);
    const context = cleanTranslationText(payload.context).slice(0, 1_000);
    if (!text) return Response.json({ error: "Select a word or phrase." }, { status: 400 });
    if (text.length > 500) return Response.json({ error: "Select no more than 500 characters to translate." }, { status: 400 });

    const requestedLanguage = access === "extension" ? payload.targetLang : undefined;
    const targetLanguage = cleanTargetLanguage(requestedLanguage);
    if (requestedLanguage !== undefined && !targetLanguage) {
      return Response.json({ error: "Invalid target language." }, { status: 400 });
    }

    const [translation] = await translateEnglishToNativeLanguage(
      [text],
      context && context !== text ? context : "",
      { request, targetLanguage, preferQuality: access === "extension", extension: access === "extension" },
    );

    return Response.json({ translation });
  } catch (error) {
    return translationError(error);
  }
}

function translationError(error: unknown) {
  if (error instanceof DeepLError && error.code === "unsupported_language") {
    return Response.json({ error: error.message, code: error.code },
      { status: 422, headers: { "Cache-Control": "no-store" } });
  }
  if (error instanceof DeepLError && (error.code === "plan_required" || error.code === "quota_exhausted")) {
    return Response.json({ error: error.message, code: error.code },
      { status: error.code === "plan_required" ? 403 : 429, headers: { "Cache-Control": "no-store" } });
  }
  console.error("Translation route failed:", error);
  if (error instanceof DeepLError && error.code === "not_configured") {
    return Response.json({ error: error.message }, { status: 503 });
  }
  const status = error instanceof DeepLError ? 502 : 500;
  return Response.json({ error: "Could not get the translation. Try again." }, { status });
}
