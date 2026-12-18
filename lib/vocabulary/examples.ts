type ExampleMetadata = {
  sentenceId?: string;
  author?: string;
  license?: string;
  attributionUrl?: string;
};

export function cleanText(value: unknown, limit = 500) {
  return typeof value === "string" ? value.trim().replace(/\s+/g, " ").slice(0, limit) : "";
}

export function cleanMetadata(value: unknown): ExampleMetadata {
  if (!value || typeof value !== "object") return {};
  const input = value as Record<string, unknown>;
  return {
    sentenceId: cleanText(input.sentenceId, 32),
    author: cleanText(input.author, 160),
    license: cleanText(input.license, 120),
    attributionUrl: cleanText(input.attributionUrl, 500),
  };
}

export function parseMetadata(value: string): ExampleMetadata {
  try {
    return cleanMetadata(JSON.parse(value));
  } catch {
    return {};
  }
}

export function validExampleId(provider: string, externalId: string) {
  return provider === "youglish"
    ? /^[A-Za-z0-9_-]{6,20}$/.test(externalId)
    : provider === "tatoeba" && /^\d+$/.test(externalId);
}
