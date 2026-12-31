import { guestStatuses, type GuestPhraseStatus, type GuestExampleProvider } from "./model.ts";

export const MAX_STATUSES = 500;
export const MAX_CUSTOM_PHRASES = 200;
export const MAX_SAVED_EXAMPLES = 500;
export const MAX_SAVED_VIDEOS = 200;

export function text(value: unknown, limit: number) {
  return typeof value === "string" ? value.trim().replace(/\s+/g, " ").slice(0, limit) : "";
}

export function nowIso(value?: string) {
  return value && !Number.isNaN(Date.parse(value)) ? value : new Date().toISOString();
}

export function isStatus(value: unknown): value is GuestPhraseStatus {
  return typeof value === "string" && (guestStatuses as readonly string[]).includes(value);
}

export function isProvider(value: unknown): value is GuestExampleProvider {
  return value === "youglish" || value === "tatoeba";
}

export function isYouTubeVideoId(value: string) {
  return /^[A-Za-z0-9_-]{11}$/.test(value);
}

export function videoLanguage() {
  return "english";
}

export function videoAccent(value: unknown) {
  const valueText = text(value, 20).toLocaleLowerCase("en");
  return valueText === "us" || valueText === "uk" ? valueText : "";
}

export function object(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
}

export function metadata(value: unknown) {
  const input = object(value);
  return Object.fromEntries(
    Object.entries(input)
      .slice(0, 8)
      .map(([key, item]) => [text(key, 80), text(item, 500)])
      .filter(([key, item]) => key && item),
  );
}

export function id(prefix: string) {
  const uuid = globalThis.crypto?.randomUUID?.();
  return `${prefix}-${uuid || Date.now().toString(36)}`;
}
