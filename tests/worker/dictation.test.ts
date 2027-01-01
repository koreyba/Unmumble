/// <reference types="@cloudflare/vitest-plugin/types" />
import { env } from "cloudflare:workers";
import { applyD1Migrations, type D1Migration } from "cloudflare:test";
import { beforeAll, beforeEach, expect, it, vi } from "vitest";
import { GET as chatList } from "../../app/api/ai/chats/route";
import { POST } from "../../app/api/ai/dictation/route";
import { GET as languages, PUT as saveLanguage } from "../../app/api/settings/native-language/route";
import { ensureUser } from "../../lib/auth";
import { createAiChatRepository } from "../../lib/ai-chat/repository";
import { accountDictationUsage } from "../../lib/dictation/usage";
import { AUTHENTICATED_USER_HEADER, encodeUserContext } from "../../lib/user-context";

const origin = "https://unmumble.test";
const user = { subject: "dictating-user", name: "Alice", email: "alice@example.test" };
const audio = btoa("\x01\x08".repeat(8000));
const run = vi.fn();
const limit = vi.fn();

beforeAll(async () => {
  await applyD1Migrations(env.DB, (env as Env & { TEST_MIGRATIONS: D1Migration[] }).TEST_MIGRATIONS);
});

const usage = () => accountDictationUsage(env.DB, user.subject);

beforeEach(async () => {
  await env.DB.prepare("DELETE FROM users").run();
  await ensureUser(user);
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

it("sends a bounded mono PCM WAV to ordinary Whisper, returning editable text and a receipt", async () => {
  const response = await submit();
  expect(response.status).toBe(200);
  const result = await response.json<{ voiceMessageId: string }>();
  expect(result).toEqual({ text: "Привет, world!", voiceMessageId: expect.stringMatching(/^dictation:[a-f0-9-]{36}$/) });
  const row = await env.DB.prepare("SELECT * FROM dictation_usage").first();
  expect(row).toEqual({
    id: result.voiceMessageId, user_id: user.subject, audio_month: expect.stringMatching(/^\d{4}-\d{2}$/),
    samples: 8000, micro_usd_per_minute: 453, sent_month: null, sent_characters: null,
  });
  expect((await usage()).history).toEqual({ clips: 1, seconds: 0.5, estimatedUsd: 0.000003775, messages: 0, characters: 0 });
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
  expect((await usage()).history.clips).toBe(0);
});

it("rejects unavailable providers and limits before inference", async () => {
  limit.mockResolvedValueOnce({ success: false });
  expect((await submit()).status).toBe(429);
  Object.assign(env, { DICTATION_MODEL: "@cf/openai/whisper-large-v3-turbo" });
  expect((await submit()).status).toBe(503);
  Object.assign(env, { DICTATION_MODEL: "@cf/openai/whisper", AI: undefined });
  expect((await submit()).status).toBe(503);
  expect(run).not.toHaveBeenCalled();
  expect((await usage()).history.clips).toBe(0);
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
  expect((await usage()).history).toMatchObject({ clips: 2, seconds: 1, messages: 0 });
});

it("counts two processed clips and one edited message, even on retries, without accepting a foreign receipt", async () => {
  const other = { ...user, subject: "other", email: "other@example.test" };
  await ensureUser(other);
  const first = await (await submit()).json<{ voiceMessageId: string }>();
  const second = await (await submit()).json<{ voiceMessageId: string }>();
  expect(second.voiceMessageId).not.toBe(first.voiceMessageId);
  const repo = createAiChatRepository(env.DB);
  const otherChat = await repo.createChat(other.subject);
  const input = { content: "Hi 🌎", clientMessageId: second.voiceMessageId, practiceContext: [] };
  await repo.beginTurn(other.subject, otherChat.id, input);
  expect((await usage()).month.messages).toBe(0);
  expect((await accountDictationUsage(env.DB, other.subject)).history.messages).toBe(0);
  const chat = await repo.createChat(user.subject);
  const turn = await repo.beginTurn(user.subject, chat.id, input);
  await expect(repo.beginTurn(user.subject, chat.id, { ...input, clientMessageId: first.voiceMessageId }))
    .rejects.toMatchObject({ code: "turn_in_progress" });
  await repo.failTurn(user.subject, chat.id, input.clientMessageId, "internal_error", turn.attempt!.id);
  expect((await repo.beginTurn(user.subject, chat.id, input)).state).toBe("retrying");
  const totals = { clips: 2, seconds: 1, estimatedUsd: 0.00000755, messages: 1, characters: 4 };
  expect(await usage()).toEqual({ month: totals, history: totals });
  await env.DB.prepare("DELETE FROM ai_chats WHERE id = ?").bind(chat.id).run();
  expect((await usage()).history).toEqual(totals);
  await env.DB.prepare("DELETE FROM users WHERE id = ?").bind(user.subject).run();
  expect((await usage()).history.clips).toBe(0);
});

it("preserves the transcript without issuing a receipt when usage storage fails", async () => {
  await env.DB.prepare("DELETE FROM users").run();
  const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  try {
    expect(await (await submit()).json()).toEqual({ text: "Привет, world!" });
    expect(warn).toHaveBeenCalledWith("Could not record dictation usage.");
    expect(run).toHaveBeenCalledTimes(1);
  } finally {
    warn.mockRestore();
  }
});

it("accepts exactly 30 seconds and rejects one additional PCM sample", async () => {
  const longest = btoa("\x01\x08".repeat(480000));
  expect((await submit({ audio: longest })).status).toBe(200);
  expect(run.mock.calls[0][1].audio).toHaveLength(960044);
  expect((await submit({ audio: longest + "AQg=" })).status).toBe(400);
  expect(run).toHaveBeenCalledTimes(1);
  expect((await usage()).history).toMatchObject({ clips: 1, seconds: 30, estimatedUsd: 0.0002265 });
});

async function advertised() {
  const headers = new Headers({ [AUTHENTICATED_USER_HEADER]: encodeUserContext(user) });
  const response = await chatList(new Request(origin + "/api/ai/chats", { headers }));
  expect(response.status).toBe(200);
  expect(response.headers.get("cache-control")).toContain("no-store");
  return response.json();
}

it.each(["ru", "uk", "de", "pt-BR", "zh-Hant"])("offers TinyASR for %s without enabling uploads in old clients", async native => {
  await env.DB.prepare("UPDATE users SET native_language = ? WHERE id = ?").bind(native, user.subject).run();
  Object.assign(env, { DICTATION_PROVIDER: "tinyasr", DICTATION_MODEL: "tinyasr-v10" });
  expect(await advertised()).toMatchObject({
    nativeLanguage: native, dictationProvider: null, localDictation: { model: "tinyasr-v10", native },
  });
  expect((await submit()).status).toBe(503);
  expect(run).not.toHaveBeenCalled();
  expect((await usage()).history.clips).toBe(0);
});

it("uses the saved speech language in chat without a translation key", async () => {
  Object.assign(env, { DICTATION_PROVIDER: "tinyasr", DICTATION_MODEL: "tinyasr-v10" });
  const url = origin + "/api/settings/native-language";
  const headers = { origin, [AUTHENTICATED_USER_HEADER]: encodeUserContext(user) };
  const response = await languages(new Request(url, { headers }));
  expect(response.status).toBe(200);
  expect(await response.json()).toMatchObject({
    languages: expect.arrayContaining([{ code: "de", name: "German" }, { code: "uk", name: "Ukrainian" }]),
  });
  const saved = await saveLanguage(new Request(url, {
    method: "PUT", headers, body: JSON.stringify({ nativeLanguage: "de" }),
  }));
  expect(saved.status).toBe(200);
  expect(await advertised()).toMatchObject({ nativeLanguage: "de", localDictation: { native: "de" } });
  Object.assign(env, { DICTATION_PROVIDER: "" });
  const list = await advertised();
  expect(list).toMatchObject({ nativeLanguage: "de" });
  expect(list).not.toHaveProperty("localDictation");
});

it("leaves typing available for unknown model versions", async () => {
  Object.assign(env, { DICTATION_PROVIDER: "tinyasr", DICTATION_MODEL: "unknown" });
  expect(await advertised()).not.toHaveProperty("localDictation");
  expect((await submit()).status).toBe(503);
});

it("uses the language from first sign-in only and respects later account preferences", async () => {
  const newUser = { ...user, subject: "new-user", email: "other@example.test" };
  await ensureUser(newUser, "de");
  await ensureUser(newUser, "uk");
  expect(await env.DB.prepare("SELECT native_language FROM users WHERE id = ?")
    .bind(newUser.subject).first("native_language")).toBe("de");
});
