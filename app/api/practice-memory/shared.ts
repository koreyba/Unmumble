import { REVIEW_ACCOUNT_HEADER, REVIEW_REQUEST_HEADER } from "@/lib/vocabulary/review-request";
import { hasSameOrigin } from "@/lib/ai-chat/contracts";
import { parseTimeZone } from "@/lib/vocabulary/page-filters";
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
  return parseTimeZone(raw);
}

/** Older clients send neither header. A new client must never reconcile another account's board. */
export function reviewRequest(request: Request, subject: string) {
  const account = request.headers.get(REVIEW_ACCOUNT_HEADER);
  const requestId = request.headers.get(REVIEW_REQUEST_HEADER);
  if ((account !== null || requestId !== null) && account !== encodeURIComponent(subject)) {
    return privateJson({ code: "review_account_changed", error: "Review account changed." }, 409);
  }
  if (requestId !== null && !readBoundedId(requestId)) {
    return privateJson({ error: "Invalid review request ID." }, 400);
  }
  return { requestId };
}
