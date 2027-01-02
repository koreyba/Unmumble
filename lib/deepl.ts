import { learningLanguage } from "./learning-context.ts";
import { env } from "cloudflare:workers";
import { reserve } from "@/lib/subscriptions/meter";
import { billingForRequest, mode } from "@/lib/subscriptions/plans";
import {
  IntegrationSecretError,
  readIntegrationSecret,
} from "@/lib/integration-secrets";
import { getAuthenticatedUser } from "@/lib/auth";
import { DEFAULT_NATIVE_LANGUAGE, getNativeLanguage } from "@/lib/native-language";

type TranslationResponse = {
  translations?: Array<{ text?: string }>;
  message?: string;
};

export class DeepLError extends Error {
  constructor(
    message: string,
    public readonly code: "not_configured" | "unsupported_language" | "upstream" | "empty" | "plan_required" | "quota_exhausted",
  ) {
    super(message);
  }
}

const DEEPL_TIMEOUT_MS = 8_000;

type DeeplCloudflareEnvironment = {
  DEEPL_DEFAULT_API_KEY?: string;
  DEEPL_API_KEY?: string;
};

export function getDefaultDeeplApiKey(): string | undefined {
  let workerKey: string | undefined;
  try {
    const serverEnv = env as unknown as DeeplCloudflareEnvironment;
    workerKey = serverEnv?.DEEPL_DEFAULT_API_KEY?.trim() || serverEnv?.DEEPL_API_KEY?.trim();
  } catch {
    // env binding not present in non-worker environments
  }
  if (workerKey) return workerKey;
  if (typeof process !== "undefined" && process?.env) {
    return process.env.DEEPL_DEFAULT_API_KEY?.trim() || process.env.DEEPL_API_KEY?.trim() || undefined;
  }
  return undefined;
}

export function cleanTranslationText(value: unknown) {
  return typeof value === "string" ? value.trim().replace(/\s+/g, " ") : "";
}

async function deeplApiKey(userId?: string) {
  let apiKey: string | undefined;
  if (userId) {
    try {
      apiKey = (await readIntegrationSecret(userId, "deepl")) || undefined;
    } catch (error) {
      if (!(error instanceof IntegrationSecretError)) throw error;
      if (mode(env) === "enforce") throw new DeepLError("Cannot read the personal translation key.", "not_configured");
    }
  }
  const personal = Boolean(apiKey);
  apiKey ||= getDefaultDeeplApiKey();
  if (!apiKey) throw new DeepLError("Translation is not configured yet.", "not_configured");
  return { apiKey, personal };
}

function deeplEndpoint(apiKey: string, path: string) {
  return `${apiKey.endsWith(":fx") ? "https://api-free.deepl.com" : "https://api.deepl.com"}${path}`;
}

type DeepLLanguage = {
  lang?: unknown;
  name?: unknown;
  usable_as_target?: unknown;
  status?: unknown;
};

// Keep the same deadline through body consumption. Explicitly reject the race
// even if a transport accepts the abort but leaves its body promise pending.
async function requestJson(url: string, init: RequestInit, signal?: AbortSignal) {
  if (signal?.aborted) throw new DOMException("Cancelled", "AbortError");
  const controller = new AbortController();
  const stopped = Promise.withResolvers<never>();
  const stop = () => {
    stopped.reject(new DOMException("Cancelled", "AbortError"));
    controller.abort();
  };
  const timeout = setTimeout(stop, DEEPL_TIMEOUT_MS);
  signal?.addEventListener("abort", stop, { once: true });
  try {
    const read = async () => {
      const response = await fetch(url, { ...init, signal: controller.signal });
      const data: unknown = await response.json().catch(() => null);
      return { response, data };
    };
    return await Promise.race([read(), stopped.promise]);
  } finally {
    clearTimeout(timeout);
    signal?.removeEventListener("abort", stop);
  }
}

export async function listDeeplTargetLanguages(userId: string) {
  const { apiKey } = await deeplApiKey(userId);
  const { response, data } = await requestJson(deeplEndpoint(apiKey, "/v3/languages?resource=translate_text"), {
    headers: { Authorization: `DeepL-Auth-Key ${apiKey}` },
  }).catch(() => { throw new DeepLError("Could not load DeepL languages.", "upstream"); });
  if (!response.ok || !Array.isArray(data)) throw new DeepLError("Could not load DeepL languages.", "upstream");
  return data.filter((item: DeepLLanguage) =>
    item?.usable_as_target === true && item.status === "stable"
    && typeof item.lang === "string" && typeof item.name === "string"
    && item.lang.split("-")[0].toLowerCase() !== learningLanguage()
  ).map((item: DeepLLanguage) => ({ code: item.lang as string, name: item.name as string }))
    .sort((a, b) => a.name.localeCompare(b.name, "en"));
}

export async function translateToNativeLanguage(
  texts: string[],
  context = "",
  options: { request?: Request; targetLanguage?: string; preferQuality?: boolean; extension?: boolean; signal?: AbortSignal } = {},
): Promise<string[]> {
  const cleaned = texts.map(cleanTranslationText).filter(Boolean);
  if (!cleaned.length) return [];

  const user = options.request ? getAuthenticatedUser(options.request) : null;
  const { apiKey, personal } = await deeplApiKey(user?.subject);
  const targetLanguage =
    options.targetLanguage || (user ? await getNativeLanguage(user.subject) : DEFAULT_NATIVE_LANGUAGE);

  if (targetLanguage.split("-")[0].toLowerCase() === learningLanguage()) {
    throw new DeepLError("Choose a different native language for translation.", "unsupported_language");
  }
  const translate = () => translateBatch(apiKey, targetLanguage, cleaned, context, options.preferQuality, options.signal);
  if (personal || mode(env) === "off") return translate();
  if (!user || !options.request) {
    if (mode(env) === "enforce") throw new DeepLError("Sign in to translate.", "plan_required");
    return translate();
  }
  const characters = cleaned.reduce((total, text) => total + Array.from(text).length, 0);
  const billing = billingForRequest(env, new URL(options.request.url));
  const reservation = await reserve(billing, user.subject, "characters", characters, options.extension ? "chrome" : "core")
    .catch(() => { throw new DeepLError("Could not check translation allowance.", "upstream"); });
  if (!reservation.ok) {
    throw new DeepLError(reservation.message, reservation.status === 403 ? "plan_required" : "quota_exhausted");
  }
  try {
    return await translate();
  } catch (error) {
    await reservation.release().catch(() => console.warn("Could not release translation allowance."));
    throw error;
  }
}

async function translateBatch(
  apiKey: string, targetLanguage: string, cleaned: string[], context: string, preferQuality?: boolean, signal?: AbortSignal,
) {
  const { response, data: payload } = await requestJson(deeplEndpoint(apiKey, "/v2/translate"), {
    method: "POST",
    headers: {
      Authorization: `DeepL-Auth-Key ${apiKey}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      text: cleaned,
      source_lang: learningLanguage().toUpperCase(),
      target_lang: targetLanguage,
      ...(preferQuality ? { model_type: "prefer_quality_optimized" } : {}),
      ...(cleanTranslationText(context) ? { context: cleanTranslationText(context) } : {}),
    }),
  }, signal).catch(error => {
    const message = error instanceof DOMException && error.name === "AbortError"
      ? "DeepL did not respond in time."
      : "DeepL is temporarily unavailable.";
    throw new DeepLError(message, "upstream");
  });
  const data = payload as TranslationResponse | null;
  if (!response.ok) {
    // Speech supports more targets than translation. Handle a rejected
    // language from either sign-in or Settings without changing the account.
    if ((response.status === 400 || response.status === 422)
      && /target[ _-]?lang|language pair/i.test(data?.message ?? "")) {
      throw new DeepLError("Translation is unavailable for this language.", "unsupported_language");
    }
    const message = data?.message || `DeepL returned HTTP ${response.status}`;
    throw new DeepLError(message, "upstream");
  }

  const translations = (data?.translations || []).map((item) => cleanTranslationText(item.text));
  if (translations.length !== cleaned.length || translations.some((item) => !item)) {
    throw new DeepLError("DeepL returned an empty translation.", "empty");
  }
  return translations;
}
