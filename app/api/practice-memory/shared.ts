import { hasSameOrigin } from "@/lib/ai-chat/contracts";
import { INVALID_TIME_ZONE_ERROR, MAX_TIME_ZONE_LENGTH } from "@/lib/vocabulary/page-filters";
import { cleanErrorContext, PRACTICE_RATINGS, type PracticeRating } from "@/lib/vocabulary/spaced-repetition";

export const MAX_RAW_ERROR_CONTEXT_LENGTH = 1000;
const MAX_ID_LENGTH = 120;

export const PRIVATE_NO_STORE_HEADERS = { "Cache-Control": "private, no-store" } as const;

export function privateJson(body: unknown, status = 200) {
  return Response.json(body, { status, headers: PRIVATE_NO_STORE_HEADERS });
}

export function requireSameOrigin(request: Request): Response | null {
  return hasSameOrigin(request) ? null : privateJson({ error: "Invalid request origin." }, 403);
}

export function isRating(value: unknown): value is PracticeRating {
  return typeof value === "string" && (PRACTICE_RATINGS as readonly string[]).includes(value);
}

export function readBoundedId(value: unknown): string {
  const trimmed = typeof value === "string" ? value.trim() : "";
  return trimmed && trimmed.length <= MAX_ID_LENGTH ? trimmed : "";
}

export function readErrorContext(
  rating: PracticeRating,
  raw: unknown,
): { ok: true; value?: string } | { ok: false; error: string } {
  if (raw === undefined || raw === null) return { ok: true, value: undefined };
  if (typeof raw !== "string") return { ok: false, error: "Invalid errorContext." };
  if (raw.length > MAX_RAW_ERROR_CONTEXT_LENGTH) {
    return { ok: false, error: "errorContext is too long." };
  }
  const cleaned = cleanErrorContext(rating, raw);
  return cleaned.ok ? { ok: true, value: cleaned.value } : cleaned;
}

export function readTimeZone(
  raw: unknown,
): { ok: true; value: string } | { ok: false; error: string } {
  if (raw === undefined || raw === null) return { ok: true, value: "UTC" };
  if (typeof raw !== "string") return { ok: false, error: INVALID_TIME_ZONE_ERROR };
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > MAX_TIME_ZONE_LENGTH) {
    return { ok: false, error: INVALID_TIME_ZONE_ERROR };
  }
  try {
    new Intl.DateTimeFormat("sv-SE", { timeZone: trimmed });
    return { ok: true, value: trimmed };
  } catch {
    return { ok: false, error: INVALID_TIME_ZONE_ERROR };
  }
}
