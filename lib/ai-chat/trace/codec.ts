import { TRACE_LIMITS, stableFailure } from "./model.ts";

export function parseJson(value: string | null) {
  if (value === null) return null;
  try {
    return JSON.parse(value) as unknown;
  } catch {
    return null;
  }
}

function canonicalize(value: unknown): unknown {
  if (value === null || typeof value === "string" || typeof value === "boolean") {
    return value;
  }
  if (typeof value === "number") {
    if (!Number.isFinite(value)) throw new TypeError("Trace JSON contains a non-finite number.");
    return value;
  }
  if (Array.isArray(value)) return value.map(canonicalize);
  if (typeof value === "object") {
    const record = value as Record<string, unknown>;
    return Object.fromEntries(
      Object.keys(record)
        .filter((key) => record[key] !== undefined)
        .sort((left, right) => left.localeCompare(right, "en"))
        .map((key) => [key, canonicalize(record[key])]),
    );
  }
  throw new TypeError("Trace JSON contains an unsupported value.");
}

export function canonicalTraceJson(value: unknown) {
  return JSON.stringify(canonicalize(value));
}

export async function sha256Hex(value: string) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return [...new Uint8Array(digest)]
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
}

export function cleanIdentifier(value: string, maximum: number) {
  const cleaned = value.normalize("NFKC").trim();
  return cleaned && [...cleaned].length <= maximum ? cleaned : null;
}

export function boundedResult(value: unknown) {
  const json = canonicalTraceJson(value);
  if (json.length <= TRACE_LIMITS.resultJsonCharacters) return { value, json };
  const fallback = stableFailure("result_too_large");
  return { value: fallback, json: canonicalTraceJson(fallback) };
}
