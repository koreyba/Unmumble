import { practiceRequest, REVIEW_COUNT_FORMAT, REVIEW_QUEUE_FORMAT, reviewResponseFormat } from "@/lib/vocabulary/review-request";
import { hasSameOrigin } from "@/lib/ai-chat/contracts";
import { parseTimeZone } from "@/lib/vocabulary/page-filters";
import {
  cleanErrorContext, getReviewBoard, getReviewCount, getReviewSnapshot, PRACTICE_RATINGS, type PracticeRating,
} from "@/lib/vocabulary/spaced-repetition";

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

export type ReviewClient = {
  requestId: string | null;
  readBoard: typeof getReviewBoard | typeof getReviewCount | typeof getReviewSnapshot;
};

/** Keep the full board for existing clients. Negotiate the format after checking the account. */
export async function reviewRequest(request: Request, subject: string): Promise<ReviewClient | Response> {
  const client = await practiceRequest(request, subject);
  if (client instanceof Response) return client;
  const { requestId } = client;
  if (requestId !== null && !readBoundedId(requestId)) {
    return privateJson({ error: "Invalid review request ID." }, 400);
  }
  const format = reviewResponseFormat(request);
  if (request.method === "GET" && format === REVIEW_COUNT_FORMAT) return { requestId, readBoard: getReviewCount };
  return { requestId, readBoard: format === REVIEW_QUEUE_FORMAT ? getReviewSnapshot : getReviewBoard };
}
