export const DEFAULT_JSON_BODY_BYTES = 16_384;

type JsonObjectResult =
  | { ok: true; value: Record<string, unknown> }
  | { ok: false; error: { code: "invalid_json" | "request_too_large"; status: number } };

export function hasJsonContentType(request: Request): boolean {
  return /^application\/json(?:;|$)/i.test(request.headers.get("Content-Type") || "");
}

export function hasSameOrigin(request: Request): boolean {
  return request.headers.get("Origin") === new URL(request.url).origin;
}

export async function readBoundedJsonObject(
  request: Request,
  maxBytes: number = DEFAULT_JSON_BODY_BYTES,
): Promise<JsonObjectResult> {
  const declaredLength = request.headers.get("Content-Length");
  if (declaredLength !== null) {
    const parsedLength = Number(declaredLength);
    if (Number.isFinite(parsedLength) && parsedLength > maxBytes) {
      return { ok: false, error: { code: "request_too_large", status: 413 } };
    }
  }

  const reader = request.body?.getReader();
  if (!reader) return { ok: false, error: { code: "invalid_json", status: 400 } };

  const chunks: Uint8Array[] = [];
  let receivedBytes = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    receivedBytes += value.byteLength;
    if (receivedBytes > maxBytes) {
      try {
        await reader.cancel();
      } catch {
        // The size verdict is already known; cancellation is best-effort cleanup.
      }
      return { ok: false, error: { code: "request_too_large", status: 413 } };
    }
    chunks.push(value);
  }

  const bytes = new Uint8Array(receivedBytes);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }

  try {
    const decoded = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    const parsed = JSON.parse(decoded) as unknown;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      throw new Error("JSON body must be an object");
    }
    return { ok: true, value: parsed as Record<string, unknown> };
  } catch {
    return { ok: false, error: { code: "invalid_json", status: 400 } };
  }
}
