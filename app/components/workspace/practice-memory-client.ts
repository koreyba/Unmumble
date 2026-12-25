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

export type PracticeRequest = <T>(url: string, init: RequestInit | undefined, fallbackError: string) => Promise<T>;

export async function requestPracticeJson<T>(
  url: string,
  init: RequestInit | undefined,
  fallbackError: string,
): Promise<T> {
  const response = await fetch(url, init);
  const data = await response.json().catch(() => null) as (T & { error?: string }) | null;
  if (!response.ok || !data) {
    throw new Error(data?.error || fallbackError);
  }
  return data;
}
