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

export async function requestPracticeJson<T>(
  url: string,
  init: RequestInit | undefined,
  fallbackError: string,
): Promise<T> {
  const response = await fetch(url, init);
  const data = await response.json().catch(() => null) as (T & { error?: string; code?: string }) | null;
  if (!response.ok || !data) {
    if (data?.code === "plan_required") throw new Error("billing.studyLocked");
    throw new Error(data?.error || fallbackError);
  }
  return data;
}
