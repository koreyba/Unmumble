/// <reference types="@cloudflare/vitest-plugin/types" />
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { env } from "cloudflare:workers";
import { applyD1Migrations, type D1Migration } from "cloudflare:test";
import { importPhrases, TRANSLATION_BUDGET_MS } from "@/lib/agent-tools/import";
import { listDeeplTargetLanguages, translateEnglishToNativeLanguage } from "@/lib/deepl";
import { AUTHENTICATED_USER_HEADER, encodeUserContext } from "@/lib/user-context";

const release = vi.fn(async () => {});
const reserve = vi.fn(async () => ({ ok: true, release }));
vi.mock("@/lib/subscriptions/meter", () => ({ reserve: () => reserve() }));
vi.mock("@/lib/integration-secrets", () => ({ readIntegrationSecret: async () => null }));

const request = new Request("https://local.test/api/translate", {
  headers: { [AUTHENTICATED_USER_HEADER]: encodeUserContext({ subject: "reader", name: "", email: "" }) },
});
const translate = () => translateEnglishToNativeLanguage(["Hello"], "", { request, targetLanguage: "de" });
const mode = (env as Env & { BILLING_MODE?: string }).BILLING_MODE;

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubEnv("DEEPL_DEFAULT_API_KEY", "synthetic");
  Object.assign(env, { BILLING_MODE: "enforce" });
});

afterEach(() => {
  Object.assign(env, { BILLING_MODE: mode });
  vi.useRealTimers();
  vi.clearAllMocks();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

for (const [endpoint, run] of [
  ["translation", translate],
  ["language list", () => listDeeplTargetLanguages("reader")],
] as const) {
  it("aborts a stalled " + endpoint + " body after receiving headers", async () => {
    const reading = Promise.withResolvers<AbortSignal>();
    const body = Promise.withResolvers<unknown>();
    vi.stubGlobal("fetch", async (_input: RequestInfo, init: RequestInit) => ({
      ok: true,
      json() {
        reading.resolve(init.signal!);
        // Even a transport that ignores cancellation must not hold up the caller.
        return body.promise;
      },
    }));
    const result = run().catch(error => error);
    const signal = await reading.promise;
    await vi.advanceTimersByTimeAsync(7_999);
    expect(signal.aborted).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect(signal.aborted).toBe(true);
    expect(await Promise.race([result, Promise.resolve("still waiting")])).toMatchObject({ code: "upstream" });
    body.resolve({ translations: [{ text: "late" }] });
    await vi.advanceTimersByTimeAsync(1);
    const expected = endpoint === "translation" ? 1 : 0;
    expect(reserve).toHaveBeenCalledTimes(expected);
    expect(release).toHaveBeenCalledTimes(expected);
    expect(vi.getTimerCount()).toBe(0);
  });
}

it("keeps a successful reservation and clears the deadline after reading the body", async () => {
  vi.stubGlobal("fetch", async () => Response.json({ translations: [{ text: "Hallo" }] }));
  expect(await translate()).toEqual(["Hallo"]);
  await vi.advanceTimersByTimeAsync(9_000);
  expect(reserve).toHaveBeenCalledTimes(1);
  expect(release).not.toHaveBeenCalled();
  expect(vi.getTimerCount()).toBe(0);
});

it("cancels the second import request at the shared deadline and releases only its reservation", async () => {
  await applyD1Migrations(env.DB, (env as Env & { TEST_MIGRATIONS: D1Migration[] }).TEST_MIGRATIONS);
  const user = { subject: "import-deadline", name: "", email: "" };
  await env.DB.prepare("INSERT INTO users (id, created_at, updated_at) VALUES (?,0,0)").bind(user.subject).run();
  const first = Promise.withResolvers<Response>();
  const started = Promise.withResolvers<void>();
  const reading = Promise.withResolvers<AbortSignal>();
  const second = Promise.withResolvers<unknown>();
  const provider = vi.fn()
    .mockImplementationOnce(() => { started.resolve(); return first.promise; })
    .mockImplementationOnce(async (_: RequestInfo, init: RequestInit) => ({
      ok: true,
      json() { reading.resolve(init.signal!); return second.promise; },
    }));
  vi.stubGlobal("fetch", provider);
  const imported = importPhrases(env.DB, user, [
    { text: "Alpha", context: "first" }, { text: "Beta", context: "second" },
  ]);
  await started.promise;
  await vi.advanceTimersByTimeAsync(2_000);
  first.resolve(Response.json({ translations: [{ text: "saved" }] }));
  const signal = await reading.promise;
  await vi.advanceTimersByTimeAsync(TRANSLATION_BUDGET_MS - 2_000);
  expect(signal.aborted).toBe(true);
  expect((await imported).rows).toMatchObject([{ translationPending: false }, { translationPending: true }]);
  second.resolve({ translations: [{ text: "late" }] });
  await vi.advanceTimersByTimeAsync(3_000);
  expect(provider).toHaveBeenCalledTimes(2);
  expect(reserve).toHaveBeenCalledTimes(2);
  expect(release).toHaveBeenCalledTimes(1);
  expect(vi.getTimerCount()).toBe(0);
});
