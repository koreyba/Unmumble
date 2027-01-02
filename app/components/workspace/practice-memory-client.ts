import { studyFetch } from "@/lib/learning-language";
import { REVIEW_ACCOUNT_HEADER } from "@/lib/vocabulary/review-request";
import { parseTimeZone } from "@/lib/vocabulary/page-filters";

export function getBrowserTimeZone(): string | undefined {
  try {
    const parsed = parseTimeZone(Intl.DateTimeFormat().resolvedOptions().timeZone);
    return parsed.ok ? parsed.value : undefined;
  } catch {
    return undefined;
  }
}

export function practiceMemoryUrl(timeZone?: string): string {
  return timeZone
    ? `/api/practice-memory?timeZone=${encodeURIComponent(timeZone)}`
    : "/api/practice-memory";
}

export class PracticeRequestError extends Error {
  readonly status: number;

  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}

export async function requestPracticeJson<T>(
  url: string,
  init: RequestInit | undefined,
  fallbackError: string,
): Promise<T> {
  const response = await studyFetch(url, init);
  const data = await response.json().catch(() => null) as (T & { error?: string; code?: string }) | null;
  if (!response.ok || !data) {
    const message = data?.code === "plan_required" ? "billing.studyLocked"
      : response.status === 401 || data?.code === "review_account_changed" ? "repeat.accountChanged"
      : data?.error || fallbackError;
    throw new PracticeRequestError(message, response.status);
  }
  if (url.startsWith("/api/phrases?")) {
    const expected = new Headers(init?.headers).get(REVIEW_ACCOUNT_HEADER);
    const { user } = data as { user?: { id: string } | null };
    if (expected && user !== undefined && (!user || encodeURIComponent(user.id) !== expected)) {
      throw new PracticeRequestError("repeat.accountChanged", 409);
    }
  }
  return data;
}
