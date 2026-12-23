const MAX_TIME_ZONE_LENGTH = 64;

export function getBrowserTimeZone(): string | undefined {
  try {
    const raw = Intl.DateTimeFormat().resolvedOptions().timeZone;
    const trimmed = typeof raw === "string" ? raw.trim() : "";
    return trimmed && trimmed.length <= MAX_TIME_ZONE_LENGTH ? trimmed : undefined;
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
  const data = await response.json().catch(() => null) as (T & { error?: string }) | null;
  if (!response.ok || !data) {
    throw new Error(data?.error || fallbackError);
  }
  return data;
}
