import { env } from "cloudflare:workers";
import { beforeEach, expect, it, vi } from "vitest";
import { POST } from "../../app/api/ai/dictation/route";
import { AUTHENTICATED_USER_HEADER, encodeUserContext } from "../../lib/user-context";

const origin = "https://unmumble.test";
const user = { subject: "dictating-user", name: "Alice", email: "alice@example.test" };
const audio = btoa("\x01\x08".repeat(8000));
const run = vi.fn();
const limit = vi.fn();

beforeEach(() => {
  run.mockReset().mockResolvedValue({ text: "  Привет, world!  ", words: [] });
  limit.mockReset().mockResolvedValue({ success: true });
  Object.assign(env, {
    AI: { run },
    DICTATION_PROVIDER: "cloudflare",
    DICTATION_MODEL: "@cf/openai/whisper",
    AI_CHAT_USER_RATE_LIMITER: { limit },
    AI_CHAT_EDGE_AGGREGATE_RATE_LIMITER: { limit },
  });
});

async function submit(body: unknown = { audio }, source = origin, signedIn = true, type = "application/json") {
  const headers = new Headers({ origin: source, "content-type": type });
  if (signedIn) headers.set(AUTHENTICATED_USER_HEADER, encodeUserContext(user));
  const result = await POST(new Request(origin + "/api/ai/dictation", {
    method: "POST", headers, body: JSON.stringify(body),
  }));
  expect(result.headers.get("cache-control")).toContain("no-store");
  return result;
}

it("sends a bounded mono PCM WAV to ordinary Whisper, returning only the editable text", async () => {
  const response = await submit();
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({ text: "Привет, world!" });
  expect(run).toHaveBeenCalledTimes(1);
  const [model, payload, options] = run.mock.calls[0];
  expect(model).toBe("@cf/openai/whisper");
  expect(Object.keys(payload)).toEqual(["audio"]);
  expect(options.signal).toBeInstanceOf(AbortSignal);
  const bytes = Uint8Array.from(payload.audio);
  expect(bytes).toHaveLength(16044);
  expect(new TextDecoder().decode(bytes.slice(0, 4))).toBe("RIFF");
  const header = new DataView(bytes.buffer);
  expect(header.getUint16(22, true)).toBe(1);
  expect(header.getUint32(24, true)).toBe(16000);
  expect(header.getUint16(34, true)).toBe(16);
  expect(header.getUint32(40, true)).toBe(16000);
  expect(Array.from(bytes.slice(44, 48))).toEqual([1, 8, 1, 8]);
  expect(limit.mock.calls[0][0].key).toMatch(/^ai-chat:dictation:user:[0-9a-f]{64}$/);
  expect(limit.mock.calls[1][0].key).toBe("ai-chat:dictation:edge-aggregate");
});

it("rejects unauthorized and untrusted requests before inference", async () => {
  expect((await submit({}, origin, false)).status).toBe(401);
  expect((await submit({}, "https://other.example")).status).toBe(403);
  expect((await submit({}, origin, true, "text/plain")).status).toBe(415);
  expect(limit).not.toHaveBeenCalled();
  expect(run).not.toHaveBeenCalled();
});

it("rejects malformed, silent, short, unaligned, oversized and client-selected model inputs", async () => {
  for (const body of [{}, { audio: "!".repeat(9000) }, { audio: "AA==" }, { audio: btoa("\0".repeat(16000)) },
    { audio: btoa("x".repeat(16001)) }, { audio, model: "another" }]) {
    expect((await submit(body)).status).toBe(400);
  }
  expect((await submit({ audio: "A".repeat(1280100) })).status).toBe(413);
  expect(run).not.toHaveBeenCalled();
});

it("rejects unavailable providers and limits before inference", async () => {
  limit.mockResolvedValueOnce({ success: false });
  expect((await submit()).status).toBe(429);
  Object.assign(env, { DICTATION_MODEL: "@cf/openai/whisper-large-v3-turbo" });
  expect((await submit()).status).toBe(503);
  Object.assign(env, { DICTATION_MODEL: "@cf/openai/whisper", AI: undefined });
  expect((await submit()).status).toBe(503);
  expect(run).not.toHaveBeenCalled();
});

it("does not expose provider failures, blank transcripts or oversized text", async () => {
  run.mockRejectedValueOnce(new Error("private upstream error"));
  const response = await submit();
  expect(response.status).toBe(502);
  expect(await response.text()).not.toContain("private");
  for (const text of ["   ", "a".repeat(4001)]) {
    run.mockResolvedValueOnce({ text });
    expect((await submit()).status).toBe(422);
  }
});

it("accepts exactly 30 seconds and rejects one additional PCM sample", async () => {
  const longest = btoa("\x01\x08".repeat(480000));
  expect((await submit({ audio: longest })).status).toBe(200);
  expect(run.mock.calls[0][1].audio).toHaveLength(960044);
  expect((await submit({ audio: longest + "AQg=" })).status).toBe(400);
  expect(run).toHaveBeenCalledTimes(1);
});
