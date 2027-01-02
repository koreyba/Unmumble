/// <reference types="@cloudflare/vitest-plugin/types" />
import { createHash } from "node:crypto";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { env } from "cloudflare:workers";
import { createExecutionContext } from "cloudflare:test";
import { expect, it, vi } from "vitest";
import { setupD1 } from "./d1-fixture";
import { appSessionCookie, issueAppSession } from "../../lib/app-session";
import { d1AppSessionStore } from "../../lib/d1-app-sessions";
import { guestLoginRedirect } from "../../lib/guest-access";
import { ensureUser } from "../../lib/auth";
import { editPracticePhrase, readPracticePhrase } from "../../lib/vocabulary/edit-practice-phrase";
import { createVocabularyRepository } from "../../lib/vocabulary/repository";
import worker from "../../worker/index";
import { exampleFeatures, vocabularyFeatures } from "../../app/ai/features";

vi.mock("vinext/server/app-router-entry", () => ({ default: { fetch: () => new Response("app") } }));
const origin = "https://unmumble.online";
const resource = origin + "/mcp";
const redirect = "https://client.example/callback";
const verifier = "a".repeat(64);

setupD1();

function send(path: string, init?: RequestInit) {
  return worker.fetch(new Request(new URL(path, origin), init), env, createExecutionContext());
}

async function consent(subject: string, examples = false, target = resource) {
  const identity = { subject, name: "Test", email: "student@example.org" };
  await ensureUser(identity);
  const session = await issueAppSession(new Request(origin), identity, d1AppSessionStore(env.DB));
  const cookie = appSessionCookie(session.token).split(";")[0];
  const registration = await send("/oauth/register", {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ client_name: "Test client", redirect_uris: [redirect],
      token_endpoint_auth_method: "none", grant_types: ["authorization_code", "refresh_token"] }),
  });
  expect(registration.status).toBe(201);
  const { client_id } = await registration.json<{ client_id: string }>();
  const hash = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier));
  const path = "/oauth/authorize?" + new URLSearchParams({
    ...(examples ? { scope: "vocabulary examples offline_access" } : {}),
    client_id, redirect_uri: redirect, resource: target, response_type: "code", state: "roundtrip",
    code_challenge_method: "S256", code_challenge: Buffer.from(hash).toString("base64url"),
  });
  const page = await send(path, { headers: { cookie } });
  expect(page.status).toBe(200);
  expect(page.headers.get("referrer-policy")).toBe("same-origin");
  const html = await page.text();
  expect(html).toContain("client.example");
  expect(html.includes("saved examples")).toBe(examples);
  const handle = html.match(/name="handle" value="([^"]+)"/)?.[1];
  expect(handle).toBeTruthy();
  const binding = page.headers.get("set-cookie")!.split(";")[0];
  function decide(decision: string, from = origin) {
    return send("/oauth/authorize", {
      method: "POST", headers: { origin: from, cookie: cookie + "; " + binding },
      body: new URLSearchParams({ handle: handle!, decision, subject }),
    });
  }
  return { decide, client_id, path, cookie };
}

async function connect(subject: string, examples = false, target = resource) {
  const { decide, client_id } = await consent(subject, examples, target);
  const approved = await decide("allow");
  expect(approved.status).toBe(303);
  const callback = new URL(approved.headers.get("location")!);
  expect(callback.searchParams.get("state")).toBe("roundtrip");
  const result = await send("/oauth/token", { method: "POST", body: new URLSearchParams({
    client_id, code: callback.searchParams.get("code")!, redirect_uri: redirect,
    code_verifier: verifier, grant_type: "authorization_code", resource: target,
  }) });
  expect(result.status).toBe(200);
  const { access_token } = await result.json<{ access_token: string }>();
  async function rpc(method: string, params: object = {}) {
    const response = await send(target, {
      method: "POST", headers: { authorization: "Bearer " + access_token,
        "content-type": "application/json", accept: "application/json, text/event-stream" },
      body: JSON.stringify({ jsonrpc: "2.0", method, params, id: 1 }),
    });
    expect(response.status).toBe(200);
    const data = await response.json<{ result: Record<string, unknown> }>();
    expect(data.result).toBeDefined();
    return data.result;
  }
  return { rpc, access_token, call: (name: string, args: object) => rpc("tools/call", { name, arguments: args }) };
}

it("advertises a protected MCP resource and rejects unauthenticated calls", async () => {
  const response = await send("/mcp", { method: "POST" });
  expect(response.status).toBe(401);
  expect(response.headers.get("www-authenticate")).toContain("resource_metadata");
  expect(await (await send("/.well-known/oauth-protected-resource/mcp")).json()).toMatchObject({ resource });
  expect(await (await send("/.well-known/oauth-authorization-server")).json()).toMatchObject({
    registration_endpoint: origin + "/oauth/register", token_endpoint: origin + "/oauth/token",
  });
});

it("uses the existing login and supports declining the connection", async () => {
  const { decide, path } = await consent("decline");
  const login = await send(path);
  expect(new URL(login.headers.get("location")!).pathname).toBe("/sign-in");
  expect(new URL(login.headers.get("location")!).searchParams.get("returnTo")).toBe(path);
  const denied = await decide("deny");
  expect(new URL(denied.headers.get("location")!).searchParams.get("error")).toBe("access_denied");
});

it("authorizes a learner and initializes a stateless MCP connection", async () => {
  const { rpc } = await connect("learner:1");
  expect(await rpc("initialize", { protocolVersion: "2025-11-25", capabilities: {},
    clientInfo: { name: "test", version: "1" } })).toMatchObject({ serverInfo: { name: "unmumble" } });
});

it("imports 95 valid rows out of 100, paginates and preserves progress on reimport", async () => {
  const { call } = await connect("batch");
  const phrases = Array.from({ length: 95 }, (_, i) => ({ text: "term " + i, translation: "слово " + i }));
  const imported = await call("add_phrases", { phrases: [...phrases,
    { text: "" }, { text: "x".repeat(241) }, {}, { text: 10 }, null] });
  expect(imported.structuredContent).toMatchObject({ added: 95, existing: 0, failed: 5 });
  const result = await call("list_phrases", { limit: 1 });
  const page = result.structuredContent as { entries: { phraseId: string; text: string }[]; nextCursor: object };
  const entry = page.entries[0];
  const next = await call("list_phrases", { cursor: page.nextCursor, limit: 1 });
  expect(next.structuredContent).toMatchObject({ entries: [{ phraseId: expect.not.stringMatching(entry.phraseId) }] });
  expect((await call("move_phrases", { phraseIds: [entry.phraseId], category: "learned" })).isError).toBeFalsy();
  const second = await call("add_phrases", { phrases: [{ text: entry.text.toUpperCase() }] });
  expect(second.structuredContent).toMatchObject({ added: 0, existing: 1, failed: 0 });
  expect((await call("list_phrases", { category: "learned" })).structuredContent)
    .toMatchObject({ entries: [{ phraseId: entry.phraseId, category: "learned" }] });
}, 15000);

it("saves all 100 phrases in the requested category in a single tool call", async () => {
  const { call } = await connect("batch-category");
  const phrases = Array.from({ length: 100 }, (_, i) => ({ text: "term " + i, translation: "слово " + i }));
  const imported = await call("add_phrases", { phrases, category: "learned" });
  expect(imported.structuredContent).toMatchObject({ added: 100, existing: 0, failed: 0 });
  expect((await call("get_vocabulary_stats", {})).structuredContent)
    .toMatchObject({ total: 100, byCategory: { to_learn: 0, learning: 0, learned: 100 } });
}, 15000);

it("filters and pages search by import category while preserving existing progress", async () => {
  const { call } = await connect("paged-search");
  const phrases = ["fresh", "fresh herbs", "fresh water"].map(text => ({ text, translation: "test" }));
  expect((await call("add_phrases", { phrases, category: "pick" })).isError).toBe(true);
  expect((await call("add_phrases", { phrases, category: "learning" })).structuredContent)
    .toMatchObject({ added: 3, failed: 0 });
  const mixed = await call("add_phrases", {
    phrases: [phrases[0], {}, { text: "fresh air", translation: "воздух" }], category: "learned",
  });
  expect(mixed.structuredContent).toMatchObject({ added: 1, failed: 1, existing: 1 });
  expect((await call("get_vocabulary_stats", {})).structuredContent).toEqual({
    total: 4, byCategory: { to_learn: 0, learning: 3, learned: 1 }, bySource: { catalog: 0, custom: 4 },
    sourcesByCategory: { to_learn: { catalog: 0, custom: 0 }, learning: { catalog: 0, custom: 3 },
      learned: { catalog: 0, custom: 1 } },
  });
  const args = { query: "fresh", category: "learning", limit: 1 };
  const first = (await call("list_phrases", args)).structuredContent as { nextCursor: object };
  expect(first).toMatchObject({ entries: [{ text: "fresh", category: "learning" }], hasMore: true });
  const cursor = first.nextCursor;
  for (const change of [{ query: "air" }, { query: undefined }, { category: "learned" }, { cursor: { ...cursor, addedAt: "invalid" } }]) {
    expect((await call("list_phrases", { ...args, cursor, ...change })).isError).toBe(true);
  }
  const next = await call("list_phrases", { ...args, limit: 2, cursor });
  expect(next.structuredContent).toMatchObject({ hasMore: false, nextCursor: null,
    entries: expect.arrayContaining(phrases.slice(1).map(({ text }) => expect.objectContaining({ text }))) });
  expect((await call("list_phrases", { query: "fresh", category: "learned" })).structuredContent)
    .toMatchObject({ entries: [{ text: "fresh air" }] });
  const unfiltered = (await call("list_phrases", { category: "learning", limit: 1 })).structuredContent as { nextCursor: object };
  expect((await call("list_phrases", { query: "fresh", category: "learning", cursor: unfiltered.nextCursor })).isError).toBe(true);
});

it("searches 240 Unicode characters without truncating the query or treating it as a wildcard", async () => {
  const { call, rpc } = await connect("long-search");
  const text = "a".repeat(239) + "b";
  const query = "я".repeat(237) + "%_🚀";
  const translation = "before " + query + " after";
  const added = await call("add_phrases", { phrases: [{ text, translation }] });
  expect(added.structuredContent).toMatchObject({ added: 1 });
  for (const value of [query, text.toUpperCase()]) {
    const result = await call("list_phrases", { query: value });
    expect(result.structuredContent).toMatchObject({ entries: [{ text, translation }] });
    expect((await call("list_phrases", { query: value + "x" })).isError).toBe(true);
  }
  for (const value of ["a".repeat(240), "%".repeat(240), "я".repeat(237) + "%x🚀"]) {
    expect((await call("list_phrases", { query: value })).structuredContent).toMatchObject({ entries: [] });
  }
  expect((await rpc("tools/list")).tools).toContainEqual(expect.objectContaining({
    name: "list_phrases",
    inputSchema: expect.objectContaining({ properties: expect.objectContaining({
      query: expect.objectContaining({ maxLength: 240 }),
    }) }),
  }));
});

it("keeps untranslated words when DeepL is unavailable and reports duplicates", async () => {
  const { call } = await connect("pending");
  const report = await call("add_phrases", { phrases: [{ text: "take it easy" }, { text: "TAKE it easy" }] });
  expect(report.structuredContent).toMatchObject({ added: 1, existing: 1, failed: 0,
    rows: [{ translationPending: true }, { status: "existing" }] });
});

it("keeps reads, edits, moves and deletion scoped to one learner", async () => {
  const { call } = await connect("owner");
  const other = await connect("other");
  await call("add_phrases", { phrases: [{ text: "take off", translation: "взлететь", context: "plane" }] });
  const found = await call("list_phrases", { query: "взлететь" });
  expect(found.structuredContent).toMatchObject({ entries: [{ text: "take off", category: "to_learn" }] });
  const { phraseId, activeMeaningId } = (found.structuredContent as {
    entries: { phraseId: string; activeMeaningId: string }[];
  }).entries[0];
  const changes = { phraseId, meaningId: activeMeaningId, translation: "снять", context: "coat" };
  expect((await other.call("list_phrases", {})).structuredContent).toMatchObject({ entries: [] });
  expect((await other.call("get_phrase", { phraseId })).isError).toBe(true);
  expect((await other.call("get_vocabulary_stats", {})).structuredContent).toMatchObject({ total: 0 });
  expect((await call("get_phrase", { phraseId })).structuredContent).toMatchObject({
    phraseId, text: "take off", category: "to_learn", activeMeaningId,
    translation: "взлететь", context: "plane", exampleCount: 0, analysis: null,
  });
  expect((await other.call("update_phrase", changes)).isError).toBe(true);
  for (const [tool, args] of [["delete_phrases", {}], ["move_phrases", { category: "learning" }]] as const) {
    expect((await other.call(tool, { phraseIds: [phraseId], ...args })).isError).toBe(true);
  }
  expect((await call("update_phrase", changes)).structuredContent)
    .toMatchObject({ translation: "снять", context: "coat" });
  expect((await call("update_phrase", { phraseId, text: "take it off" })).structuredContent)
    .toMatchObject({ text: "take it off" });
  expect((await call("delete_phrases", { phraseIds: [phraseId] })).isError).toBeFalsy();
  expect((await call("list_phrases", {})).structuredContent).toMatchObject({ entries: [] });
});

it("plays unsaved text without adding it until an explicit add_phrases call", async () => {
  const { call } = await connect("listen-only");
  const phrase = "C++ & C#";
  const result = await call("start_listening_practice", { text: `  ${phrase}  ` });
  const url = origin + "/trainer?phrase=C%2B%2B+%26+C%23&play=1&study=en";
  expect(result.structuredContent).toEqual({ phrase, url });
  expect(result.content).toEqual([{ type: "text", text: `[Practice in Unmumble](${url})` }]);
  expect((await call("list_phrases", {})).structuredContent).toMatchObject({ entries: [] });

  const saved = await call("add_phrases", { phrases: [{ text: phrase, translation: "Языки программирования" }] });
  expect(saved.structuredContent).toMatchObject({ added: 1, existing: 0, failed: 0 });
  expect((await call("list_phrases", {})).structuredContent).toMatchObject({ entries: [{ text: phrase }] });
});

it("deletes a card's personal translation using an opaque target and fresh versions", async () => {
  const { call } = await connect("select-owner");
  const other = await connect("select-other");
  const text = "translation sample bank";
  const phrases = [{ text, translation: "берег", context: "river" }, { text, translation: "банк", context: "account" }];
  const saved = await call("add_phrases", { category: "learning", phrases });
  const [shore, { phraseId }] = (saved.structuredContent as { rows: { phraseId: string }[] }).rows;
  const read = async () => (await call("get_phrase", { phraseId })).structuredContent as {
    meaningTarget: { meaningId: string; version: string };
  };
  const initial = await read();
  const remove = { phraseId, ...initial.meaningTarget };
  expect((await other.call("delete_meaning", remove)).isError).toBe(true);
  expect((await call("delete_meaning", { phraseId, meaningId: remove.meaningId })).isError).toBe(true);
  const deleted = (await call("delete_meaning", remove)).structuredContent;
  expect(deleted).toMatchObject({
    category: "learning", activeMeaningId: null, translation: "", context: "", meaningTarget: null,
  });
  expect(deleted).not.toHaveProperty("meanings");
  expect(JSON.stringify(deleted)).not.toContain("банк");
  expect((await call("delete_meaning", remove)).isError).toBe(true);
  expect((await call("list_phrases", { query: "банк" })).structuredContent).toMatchObject({ entries: [] });
  expect((await call("list_phrases", { query: "account" })).structuredContent).toMatchObject({ entries: [] });
  expect((await call("get_phrase", { phraseId: shore.phraseId })).structuredContent).toMatchObject({ translation: "берег", context: "river" });
  expect((await call("get_vocabulary_stats", {})).structuredContent).toMatchObject({ total: 2, byCategory: { learning: 2 } });
});

it("separates actions for client approvals, documents every parameter and exposes the listening widget", async () => {
  const { call, rpc } = await connect("practice", true);
  const { tools } = await rpc("tools/list") as {
    tools: {
      name: string;
      description?: string;
      annotations?: Record<string, unknown>;
      inputSchema?: { properties?: Record<string, { description?: string; properties?: Record<string, { description?: string }>; items?: { properties?: Record<string, { description?: string }> } }> };
      _meta?: { ui: { resourceUri: string } };
    }[];
  };
  expect(tools).toMatchObject(expect.arrayContaining([
    expect.objectContaining({ name: "delete_phrases", annotations: expect.objectContaining({ destructiveHint: true }) }),
    expect.objectContaining({ name: "delete_meaning", annotations: expect.objectContaining({ destructiveHint: true }) }),
    expect.objectContaining({ name: "update_phrase", annotations: expect.objectContaining({ destructiveHint: true }) }),
    expect.objectContaining({ name: "move_phrases", annotations: expect.objectContaining({ readOnlyHint: false, destructiveHint: false, idempotentHint: true }) }),
    expect.objectContaining({ name: "list_phrases", annotations: expect.objectContaining({ readOnlyHint: true }) }),
    expect.objectContaining({ name: "get_phrase", annotations: expect.objectContaining({ readOnlyHint: true }) }),
    expect.objectContaining({ name: "get_vocabulary_stats", annotations: expect.objectContaining({ readOnlyHint: true }) }),
  ]));
  const names = tools.map(tool => tool.name);
  for (const removed of ["search_phrases", "update_phrases", "select_meaning", "hide_translation", "start_practice"]) {
    expect(names).not.toContain(removed);
  }
  const missingDescriptions: string[] = [];
  function checkSchema(path: string, schema: Record<string, unknown> | undefined) {
    if (!schema) return;
    if (schema.properties && typeof schema.properties === "object") {
      for (const [key, prop] of Object.entries(schema.properties as Record<string, Record<string, unknown>>)) {
        if (typeof prop.description !== "string" || !prop.description.trim()) {
          missingDescriptions.push(`${path}.${key}`);
        }
        checkSchema(`${path}.${key}`, prop);
      }
    }
    if (schema.items && typeof schema.items === "object") {
      checkSchema(`${path}[]`, schema.items as Record<string, unknown>);
    }
  }
  for (const tool of tools) {
    if (!tool.description?.trim()) missingDescriptions.push(tool.name);
    checkSchema(tool.name, tool.inputSchema as Record<string, unknown>);
  }
  expect(missingDescriptions).toEqual([]);
  const result = await call("start_listening_practice", { text: "rock & roll?" });
  expect(result.structuredContent).toMatchObject({ url: origin + "/trainer?phrase=rock+%26+roll%3F&play=1&study=en" });
  expect(JSON.stringify(result.content)).toContain("/trainer?phrase=");
  const uri = tools.find(tool => tool.name === "start_listening_practice")!._meta!.ui.resourceUri;
  const widget = await rpc("resources/read", { uri });
  expect(widget.contents).toMatchObject([{ mimeType: "text/html;profile=mcp-app",
    text: expect.stringContaining("ui/notifications/tool-result") }]);
});

it("supports the official client over Streamable HTTP and advertises a single account grant", async () => {
  const { access_token } = await connect("sdk");
  const transport = new StreamableHTTPClientTransport(new URL(resource), {
    requestInit: { headers: { authorization: "Bearer " + access_token } },
    fetch: async (url, init) => send(String(url), init),
  });
  const client = new Client({ name: "test", version: "1" });
  try {
    await client.connect(transport);
    const tools = await client.listTools();
    expect(tools.tools.map(tool => tool.name).sort()).toEqual(Object.values(vocabularyFeatures).flat().sort());
    expect(tools.tools.map(tool => tool.name)).toEqual(expect.arrayContaining([
      "list_catalog", "add_catalog_phrase",
      "log_practice", "get_review_candidates", "get_upcoming_reviews", "get_practice_history", "delete_practice_event",
    ]));
    const result = await client.callTool({ name: "start_listening_practice", arguments: { text: "how are you" } });
    expect(result.structuredContent).toMatchObject({ url: resource.replace("/mcp", "/trainer?phrase=how+are+you&play=1&study=en") });
    const added = await client.callTool({ name: "add_phrases", arguments: { phrases: [{ text: "catch up", translation: "наверстать" }], category: "learning" } });
    const phraseId = (added.structuredContent as { rows: { phraseId: string }[] }).rows[0].phraseId;
    const beforeLog = await client.callTool({ name: "get_review_candidates", arguments: { category: "learning" } });
    expect((beforeLog.structuredContent as { candidates: { phraseId: string }[] }).candidates.map(c => c.phraseId)).toContain(phraseId);
    const logged = await client.callTool({ name: "log_practice", arguments: { entries: [{ phraseId, rating: "easy" }] } });
    expect(logged.structuredContent).toMatchObject({
      recorded: 1,
      updated: 0,
      failed: 0,
      results: [{ ok: true, practice: { retrievability: 0.9, lastRating: "easy" } }],
    });
    const loggedPractice = (logged.structuredContent as { results: Array<{ practice: { lastPracticedAt: string; nextReviewAt: string; retrievability: number } }> }).results[0].practice;
    expect(Date.parse(loggedPractice.nextReviewAt) - Date.parse(loggedPractice.lastPracticedAt)).toBe(86_400_000);
    const phraseAfterLog = await client.callTool({ name: "get_phrase", arguments: { phraseId } });
    expect(phraseAfterLog.structuredContent).toMatchObject({
      practice: { nextReviewAt: loggedPractice.nextReviewAt, retrievability: 0.9, lastRating: "easy" },
    });
    const afterLog = await client.callTool({ name: "get_review_candidates", arguments: { category: "learning" } });
    expect((afterLog.structuredContent as { candidates: { phraseId: string }[] }).candidates.map(c => c.phraseId)).not.toContain(phraseId);
    const upcoming = await client.callTool({ name: "get_upcoming_reviews", arguments: { fromDay: 1, toDay: 1 } });
    expect(upcoming.structuredContent).toMatchObject({
      dueToday: 0,
      days: [{ day: 1, total: 1, learning: 1, learned: 0 }],
      cards: [{ phraseId, translation: "наверстать", nextReviewAt: loggedPractice.nextReviewAt, lastRating: "easy" }],
    });
    const history = await client.callTool({ name: "get_practice_history", arguments: { phraseId } });
    const eventId = (history.structuredContent as { entries: { eventId: string }[] }).entries[0].eventId;
    const deleted = await client.callTool({ name: "delete_practice_event", arguments: { phraseId, eventId } });
    expect(deleted.structuredContent).toMatchObject({ deleted: true, phraseId, eventId, practice: null });
    expect(await (await send("/.well-known/oauth-protected-resource/mcp")).json())
      .toMatchObject({ scopes_supported: ["vocabulary"] });
  } finally {
    await client.close();
  }
});

it("translates only missing terms in the learner’s language and links to a saved phrase", async () => {
  const { call } = await connect("translated");
  await env.DB.prepare("UPDATE users SET native_language = ? WHERE id = ?").bind("DE", "translated").run();
  vi.stubEnv("DEEPL_DEFAULT_API_KEY", "worker-test");
  const translate = vi.spyOn(globalThis, "fetch").mockResolvedValue(
    Response.json({ translations: [{ text: "etwas" }] }),
  );
  try {
    await call("add_phrases", { phrases: [{ text: "today", translation: "heute" }] });
    const report = await call("add_phrases", { phrases: [{ text: "today" }, { text: "something" }, { text: "SOMETHING" }] });
    expect(translate).toHaveBeenCalledTimes(1);
    expect(JSON.parse(String(translate.mock.calls[0][1]?.body))).toMatchObject({ text: ["something"], target_lang: "DE" });
    const rows = (report.structuredContent as { rows: { phraseId: string }[] }).rows;
    const phraseId = rows[1].phraseId;
    expect((await call("start_listening_practice", { phraseId })).structuredContent)
      .toMatchObject({ url: origin + "/trainer?phrase=something&phraseId=" + phraseId + "&play=1&study=en" });
    expect((await call("list_phrases", { query: "etwas" })).structuredContent)
      .toMatchObject({ entries: [{ phraseId, translation: "etwas" }] });
  } finally {
    translate.mockRestore();
    vi.unstubAllEnvs();
  }
});

it("accepts a browser consent form only from the same origin and only once", async () => {
  const { decide, path } = await consent("browser");
  const login = await send(path);
  const target = guestLoginRedirect(new Request(login.headers.get("location")!));
  expect(target.pathname).toBe("/oauth/authorize");
  expect(target.searchParams.get("state")).toBe("roundtrip");
  expect((await decide("allow", "https://unrelated.example")).status).toBe(403);
  expect((await decide("allow")).status).toBe(303);
  expect((await decide("allow")).status).toBe(400);
});

it("reports the HTTPS requirement on a non-local HTTP deployment", async () => {
  const response = await send("http://unmumble.online/mcp", { method: "POST" });
  expect(response.status).toBe(400);
  expect(await response.text()).toContain("HTTPS");
});

const river = "We sat on the river bank.";
const account = "I have an account at the bank.";

it.each([true, false])("gives each translation its own card across contexts (same import: %s)", async sameImport => {
  const { call } = await connect("bank-" + sameImport);
  vi.stubEnv("DEEPL_DEFAULT_API_KEY", "worker-test");
  const translate = vi.spyOn(globalThis, "fetch").mockImplementation(async (_, init) => {
    const { context } = JSON.parse(String(init?.body));
    return Response.json({ translations: [{ text: context === river ? "берег" : "банк" }] });
  });
  try {
    const first = { text: "bank", context: river };
    const second = { text: "bank", context: account };
    if (sameImport) {
      expect((await call("add_phrases", { phrases: [first, second] })).structuredContent)
        .toMatchObject({ added: 2, existing: 0, failed: 0 });
    } else {
      await call("add_phrases", { phrases: [first] });
      await call("add_phrases", { phrases: [second] });
    }
    const reimport = await call("add_phrases", { phrases: [second, first] });
    expect(reimport.structuredContent).toMatchObject({ added: 0, existing: 2, failed: 0 });
    const [money, shore] = (reimport.structuredContent as { rows: { phraseId: string }[] }).rows;
    expect(money.phraseId).not.toBe(shore.phraseId);
    expect(translate).toHaveBeenCalledTimes(2);
    const requests = translate.mock.calls.map(([, init]) => JSON.parse(String(init?.body)));
    expect(requests).toEqual(expect.arrayContaining([river, account].map(context =>
      expect.objectContaining({ text: ["bank"], context }))));
    expect((await call("list_phrases", {})).structuredContent).toMatchObject({
      entries: expect.arrayContaining([
        expect.objectContaining({ phraseId: shore.phraseId, translation: "берег", context: river }),
        expect.objectContaining({ phraseId: money.phraseId, translation: "банк", context: account }),
      ]),
    });
  } finally {
    translate.mockRestore();
    vi.unstubAllEnvs();
  }
});

it("updates a specific translation in place and rejects creating a new card via update_phrase", async () => {
  const { call } = await connect("independent-cards");
  const other = await connect("independent-peer");
  const bank = { text: "bank", translation: "банк, финучреждение", context: account };
  const added = await call("add_phrases", { phrases: [bank], category: "learned" });
  const phraseId = (added.structuredContent as { rows: { phraseId: string }[] }).rows[0].phraseId;
  const newCard = { phraseId, translation: "берег", context: river };
  expect((await other.call("update_phrase", newCard)).isError).toBe(true);
  expect((await call("update_phrase", newCard)).isError).toBe(true);
  const addedShore = await call("add_phrases", { phrases: [{ text: "bank", translation: "берег", context: river }] });
  const shoreId = (addedShore.structuredContent as { rows: { phraseId: string }[] }).rows[0].phraseId;
  expect(shoreId).not.toBe(phraseId);
  const shore = (await call("get_phrase", { phraseId: shoreId })).structuredContent as {
    phraseId: string; activeMeaningId: string; category: string; translation: string; context: string;
  };
  expect(shore).toMatchObject({ category: "to_learn", translation: "берег", context: river });
  expect(shore).not.toHaveProperty("meanings");
  const edit = { phraseId: shore.phraseId, meaningId: shore.activeMeaningId };
  expect((await call("update_phrase", { ...edit, translation: "финучреждение, БАНК" })).isError).toBe(true);
  expect((await call("update_phrase", { ...edit, context: "A grassy bank." })).structuredContent)
    .toMatchObject({ phraseId: shore.phraseId, translation: "берег", context: "A grassy bank." });
  expect((await call("get_phrase", { phraseId })).structuredContent).toMatchObject({
    ...bank, category: "learned",
  });
  const phraseIds = [phraseId, shore.phraseId];
  expect((await call("move_phrases", { phraseIds, category: "learning" })).isError).toBeFalsy();
  expect((await call("get_vocabulary_stats", {})).structuredContent).toMatchObject({ total: 2, byCategory: { learning: 2 } });
  expect((await call("delete_phrases", { phraseIds: [shore.phraseId] })).isError).toBeFalsy();
  expect((await call("get_phrase", { phraseId })).structuredContent).toMatchObject({ ...bank, category: "learning" });
});

it("reports conflicting contexts for the same translation without overwriting the first one", async () => {
  const { call } = await connect("identical-meaning");
  const first = { text: "bank", translation: "банк", context: account };
  const second = { ...first, context: "The bank is closed." };
  const result = await call("add_phrases", { phrases: [first, second] });
  expect(result.structuredContent).toMatchObject({
    added: 1, existing: 1, failed: 0, rows: [{ status: "added" }, { index: 1, warning: "context_conflict" }],
  });
  expect((await call("list_phrases", {})).structuredContent)
    .toMatchObject({ entries: [{ context: account }] });
});

it("does not translate a manually cleared card on reimport, including a new context", async () => {
  const subject = "manual-clear";
  const { call } = await connect(subject);
  const text = "an uncommon trial phrase";
  const added = await call("add_phrases", { phrases: [{ text, translation: "тест" }] });
  const id = (added.structuredContent as { rows: { phraseId: string }[] }).rows[0].phraseId;
  const before = await readPracticePhrase(env.DB, subject, id);
  expect(await editPracticePhrase(env.DB, subject, before!, { text, translation: "" })).toBe(id);
  vi.stubEnv("DEEPL_DEFAULT_API_KEY", "worker-test");
  const translate = vi.spyOn(globalThis, "fetch").mockResolvedValue(Response.json({ translations: [{ text: "заново" }] }));
  try {
    const report = await call("add_phrases", { phrases: [{ text }, { text, context: "Another sentence" }] });
    expect(report.structuredContent).toMatchObject({ existing: 2, failed: 0 });
    expect(translate).not.toHaveBeenCalled();
    expect((await call("list_phrases", {})).structuredContent).toMatchObject({ entries: [{ translation: "", activeMeaningId: null }] });
    expect(await readPracticePhrase(env.DB, subject, id)).toMatchObject({ translation: "", practice_meaning_id: "" });
    expect((await call("get_phrase", { phraseId: id })).structuredContent)
      .toMatchObject({ translation: "", activeMeaningId: null, meaningTarget: null });
  } finally {
    translate.mockRestore();
    vi.unstubAllEnvs();
  }
});

it("returns only the selected translation even when a legacy card has many stored alternatives", async () => {
  const subject = "many-meanings";
  const { call } = await connect(subject);
  const text = "sample audit phrase";
  const report = await call("add_phrases", { phrases: [{ text, translation: "first" }] });
  const phraseId = (report.structuredContent as { rows: { phraseId: string }[] }).rows[0].phraseId;
  const repo = createVocabularyRepository(env.DB);
  // A generated meaning ID can itself start with "meaning-22".
  const hidden = "hidden-translation-";
  for (let i = 2; i <= 25; i++) await repo.addMeaning(subject, { phraseId, translation: hidden + i });
  const selected = await repo.addMeaning(subject, { phraseId, translation: "selected", context: "selected example" });
  await env.DB.prepare("UPDATE phrase_progress SET practice_meaning_id = ? WHERE user_id = ? AND phrase_id = ?")
    .bind(selected.id, subject, phraseId).run();
  const card = { phraseId, text, translation: "selected", context: "selected example", activeMeaningId: selected.id };
  const detail = await call("get_phrase", { phraseId });
  expect(detail.structuredContent).toMatchObject({ ...card, meaningTarget: { meaningId: selected.id, version: expect.any(String) } });
  expect(detail.structuredContent).not.toHaveProperty("meanings");
  for (const args of [{}, { query: "selected" }] as const) {
    const page = await call("list_phrases", args);
    expect(page.structuredContent).toMatchObject({ entries: [card] });
    expect(page.structuredContent).not.toHaveProperty("entries.0.meanings");
    expect(JSON.stringify(page)).not.toContain(hidden);
  }
  expect((await call("list_phrases", { query: hidden + 22 })).structuredContent).toMatchObject({ entries: [] });
  const edited = await call("update_phrase", { phraseId, meaningId: selected.id, translation: "edited" });
  expect(edited.structuredContent).toMatchObject({ ...card, translation: "edited" });
  expect(edited.structuredContent).not.toHaveProperty("meanings");
}, 15000);

it("respects a manual clear while a new context is being translated", async () => {
  const subject = "clear-in-flight";
  const { call } = await connect(subject);
  const text = "bank";
  const added = await call("add_phrases", { phrases: [{ text, translation: "берег", context: river }] });
  const id = (added.structuredContent as { rows: { phraseId: string }[] }).rows[0].phraseId;
  const before = await readPracticePhrase(env.DB, subject, id);
  vi.stubEnv("DEEPL_DEFAULT_API_KEY", "worker-test");
  const translate = vi.spyOn(globalThis, "fetch").mockImplementation(async () => {
    await editPracticePhrase(env.DB, subject, before!, { text, translation: "" });
    return Response.json({ translations: [{ text: "банк" }] });
  });
  try {
    const report = await call("add_phrases", { phrases: [{ text, context: account }] });
    expect(translate).toHaveBeenCalledTimes(1);
    expect(report.structuredContent).toMatchObject({ existing: 1, rows: [{ warning: "context_not_saved" }] });
    expect((await call("list_phrases", {})).structuredContent).toMatchObject({ entries: [{ translation: "", activeMeaningId: null }] });
    expect(await readPracticePhrase(env.DB, subject, id)).toMatchObject({ translation: "", practice_meaning_id: "" });
  } finally {
    translate.mockRestore();
    vi.unstubAllEnvs();
  }
});

it("edits a saved catalog phrase and its active meaning together, keeping each learner's linked records", async () => {
  const subject = "copy-owner";
  const { call } = await connect(subject);
  const other = await connect("copy-peer");
  const db = env.DB;
  const text = "tell him";
  const phraseId = "a01";
  const phrases = [
    { text, translation: "скажи ему", context: "first" },
    { text, translation: "сообщи ему", context: "second" },
  ];
  for (const [user, client] of [[subject, call], ["copy-peer", other.call]] as const) {
    const saved = await client("add_phrases", { phrases: [phrases[0]], category: "learning" });
    expect(saved.structuredContent).toMatchObject({ added: 1, existing: 0, rows: [{ phraseId }] });
    // Simulate an existing catalog card with a second, previously saved meaning.
    await createVocabularyRepository(db).addMeaning(user, { phraseId, ...phrases[1] });
    await db.batch([
      db.prepare(`INSERT INTO phrase_examples (id, user_id, phrase_id, provider, external_id, query, created_at)
        VALUES (?, ?, ?, 'youglish', 'example0001', ?, 0)`).bind(user, user, phraseId, text),
      db.prepare(`INSERT INTO saved_videos (id, user_id, youtube_video_id, origin_phrase_id, created_at, updated_at)
        VALUES (?, ?, 'example0001', ?, 0, 0)`).bind(user, user, phraseId),
      db.prepare("INSERT INTO ai_chats (id, user_id, title, created_at, updated_at) VALUES (?, ?, 'Practice', 0, 0)")
        .bind(user, user),
      db.prepare(`INSERT INTO ai_chat_practice_items (id, chat_id, phrase_id, text_snapshot, meaning_mode, created_at, updated_at)
        VALUES (?, ?, ?, ?, 'all_saved', 0, 0)`).bind(user, user, phraseId, text),
    ]);
  }
  const peer = await other.call("get_phrase", { phraseId });
  const original = await call("get_phrase", { phraseId });
  const first = original.structuredContent as { activeVersion: string; activeMeaningId: string; translation: string };
  const second = await db.prepare("SELECT id FROM phrase_meanings WHERE user_id = ? AND phrase_id = ? AND id <> ?")
    .bind(subject, phraseId, first.activeMeaningId).first<{ id: string }>();
  await db.prepare("UPDATE phrase_progress SET practice_meaning_id = ? WHERE user_id = ? AND phrase_id = ?")
    .bind(second!.id, subject, phraseId).run();
  const selection = await call("get_phrase", { phraseId });
  const { activeVersion } = selection.structuredContent as { activeVersion: string };
  const before = await createVocabularyRepository(db).getEntry(subject, phraseId);
  const edit = { phraseId, activeVersion, text: "  tell   him later ", translation: "сообщи ему позже", context: "later" };
  for (const invalid of [
    { ...edit, activeVersion: undefined }, { ...edit, activeVersion: first.activeVersion },
    { ...edit, translation: first.translation.toUpperCase() },
    { ...edit, meaningId: first.activeMeaningId },
  ]) expect((await call("update_phrase", invalid)).isError).toBe(true);
  expect((await other.call("update_phrase", edit)).isError).toBe(true);
  expect((await call("get_phrase", { phraseId })).structuredContent).toEqual(selection.structuredContent);
  const saved = (await call("update_phrase", edit)).structuredContent as { phraseId: string; activeVersion: string };
  expect(saved).toMatchObject({
    sourceType: "custom", text: "tell him later", category: "learning", translation: edit.translation,
    addedAt: before!.addedAt, updatedAt: before!.updatedAt, context: "later", activeMeaningId: second!.id,
    exampleCount: 1, analysis: null,
  });
  expect(saved.phraseId).not.toBe(phraseId);
  expect((await call("get_phrase", { phraseId: saved.phraseId })).structuredContent).toEqual(saved);
  expect((await call("get_phrase", { phraseId })).isError).toBe(true);
  expect((await call("update_phrase", edit)).isError).toBe(true);
  expect((await other.call("get_phrase", { phraseId: saved.phraseId })).isError).toBe(true);
  expect((await other.call("get_phrase", { phraseId })).structuredContent).toEqual(peer.structuredContent);
  for (const [user, target] of [[subject, saved.phraseId], ["copy-peer", phraseId]]) {
    expect(await db.prepare("SELECT origin_phrase_id FROM saved_videos WHERE id = ?").bind(user).first("origin_phrase_id"))
      .toBe(target);
    expect(await db.prepare("SELECT phrase_id FROM ai_chat_practice_items WHERE id = ?").bind(user).first("phrase_id"))
      .toBe(target);
  }
  expect((await call("get_vocabulary_stats", {})).structuredContent)
    .toMatchObject({ total: 1, bySource: { catalog: 0, custom: 1 } });
  const revise = { phraseId: saved.phraseId, text: "tell him soon", translation: "сообщи ему скоро" };
  expect((await call("update_phrase", revise)).isError).toBe(true);
  expect((await call("update_phrase", { ...revise, activeVersion: saved.activeVersion })).structuredContent)
    .toMatchObject({ ...revise, activeMeaningId: second!.id, context: "later" });
  expect((await call("update_phrase", { ...revise, activeVersion: saved.activeVersion })).isError).toBe(true);
});

it("renames a catalog phrase without revealing cleared translations or editing the original", async () => {
  const { call } = await connect("hidden-fork");
  const phraseId = "hidden-catalog";
  const text = "Hidden catalog example";
  await env.DB.prepare(`INSERT INTO phrases (id, text, pattern, source_type, translation, context, created_at, updated_at)
    VALUES (?, ?, '', 'preset', 'catalog', 'shared context', 0, 0)`).bind(phraseId, text).run();
  const added = await call("add_phrases", { phrases: [{ text, translation: "mine", context: "my context" }] });
  expect(added.structuredContent).toMatchObject({ rows: [{ phraseId }] });
  await env.DB.prepare("UPDATE phrase_progress SET practice_meaning_id = '' WHERE user_id = ? AND phrase_id = ?")
    .bind("hidden-fork", phraseId).run();
  const hidden = (await call("get_phrase", { phraseId })).structuredContent as { activeVersion: string };
  const edit = { phraseId, text: "My hidden example", activeVersion: hidden.activeVersion };
  expect((await call("update_phrase", { ...edit, context: "cannot attach" })).isError).toBe(true);
  const copy = await call("update_phrase", edit);
  expect(copy.structuredContent).toMatchObject({
    text: edit.text, sourceType: "custom", activeMeaningId: null, translation: "", context: "",
  });
  expect(await env.DB.prepare("SELECT text, translation, context FROM phrases WHERE id = ?").bind(phraseId).first())
    .toEqual({ text, translation: "catalog", context: "shared context" });
});

it("keeps the active catalog translation and context when only the wording changes", async () => {
  const { call } = await connect("catalog-default");
  const phraseId = "shared-default";
  const text = "Catalog wording";
  await env.DB.prepare(`INSERT INTO phrases (id, text, pattern, source_type, translation, context, created_at, updated_at)
    VALUES (?, ?, '', 'preset', 'catalog', 'shared context', 0, 0)`).bind(phraseId, text).run();
  await call("add_phrases", { phrases: [{ text }], category: "learned" });
  const card = (await call("get_phrase", { phraseId })).structuredContent as { activeVersion: string };
  expect(card).toMatchObject({ activeMeaningId: "legacy" });
  const same = await call("update_phrase", { phraseId, text: "Catalog  wording", activeVersion: card.activeVersion });
  expect(same.structuredContent).toEqual(card);
  const copy = await call("update_phrase", { phraseId, text: "New wording", activeVersion: card.activeVersion });
  expect(copy.structuredContent).toMatchObject({
    sourceType: "custom", text: "New wording", category: "learned", translation: "catalog",
    context: "shared context", activeMeaningId: expect.any(String),
  });
});

it("filters and pages the learner's Practice queue and finds context, pattern and IPA", async () => {
  const subject = "practice-filters";
  const { call } = await connect(subject);
  const peer = await connect("practice-filters-peer");
  const phrases = [{ text: "tell him", translation: "первое" }, { text: "did you", translation: "второе" },
    { text: "First custom", translation: "custom" }, { text: "Second custom", translation: "custom" }];
  await call("add_phrases", { phrases, category: "learning" });
  await peer.call("add_phrases", { phrases: [{ text: "tell him", translation: "foreign", context: "private token" }] });
  const db = env.DB;
  const repo = createVocabularyRepository(db);
  for (let i = 0; i < 9; i++) {
    const added = await repo.addMeaning(subject, { phraseId: "a01", translation: "variant " + i, context: "example marker " + i });
    if (i === 8) await db.prepare("UPDATE phrase_progress SET practice_meaning_id = ? WHERE user_id = ? AND phrase_id = 'a01'")
      .bind(added.id, subject).run();
  }
  await db.prepare(`UPDATE phrase_progress SET updated_at = CASE WHEN phrase_id = 'a01' THEN '2020-03-04 11:00:00'
    WHEN phrase_id = 'a07' THEN '2020-03-04T11:00:00.000Z' ELSE updated_at END WHERE user_id = ?`).bind(subject).run();
  const analysis = await db.prepare(`SELECT a.pattern, a.ipa, m.mechanism FROM catalog_phrase_analysis a
    JOIN phrase_mechanisms m ON m.phrase_id = a.phrase_id WHERE a.phrase_id = 'a01' LIMIT 1`)
    .first<{pattern: string; ipa: string; mechanism: string}>();
  expect(analysis).toBeTruthy();
  const filters = { category: "learning", sourceType: "catalog", sort: "added_asc", timeGroup: "earlier", timeZone: "Europe/Zagreb" };
  const page = (await call("list_phrases", { ...filters, limit: 1 })).structuredContent as { nextCursor: object };
  expect(page).toMatchObject({ entries: [{ phraseId: "a01" }], hasMore: true });
  const cursor = page.nextCursor;
  expect((await call("list_phrases", { ...filters, cursor })).structuredContent)
    .toMatchObject({ entries: [{ phraseId: "a07" }], hasMore: false });
  for (const change of [{ sourceType: "custom" }, { sort: "added_desc" }, { category: "learned" },
    { timeGroup: "today" }, { timeZone: "UTC" }, { mechanism: "elision" }]) {
    expect((await call("list_phrases", { ...filters, cursor, ...change })).isError).toBe(true);
  }
  expect((await call("list_phrases", { ...filters, timeZone: "bad-zone" })).isError).toBe(true);
  expect((await call("list_phrases", { sourceType: "custom", timeGroup: "today" })).structuredContent)
    .toMatchObject({ entries: [{ sourceType: "custom" }, { sourceType: "custom" }] });
  for (const query of [analysis!.ipa, analysis!.pattern, "marker 8"]) {
    const found = await call("list_phrases", { query, ...filters, mechanism: analysis!.mechanism });
    expect(found.structuredContent).toMatchObject({ entries: expect.arrayContaining([expect.objectContaining({ phraseId: "a01" })]) });
  }
  const found = await call("list_phrases", { query: "marker 8" });
  expect((found.structuredContent as {entries:{context:string}[]}).entries[0].context)
    .toBe("example marker 8");
  expect((await call("list_phrases", { query: "private token" })).structuredContent).toMatchObject({ entries: [] });
  const search = { query: "custom", sourceType: "custom", sort: "added_desc", limit: 1 };
  const first = (await call("list_phrases", search)).structuredContent as { nextCursor: object; entries: object[] };
  const next = await call("list_phrases", { ...search, cursor: first.nextCursor });
  expect(next.structuredContent).toMatchObject({ hasMore: false });
  expect((next.structuredContent as { entries: object[] }).entries).not.toEqual(first.entries);
  expect((await call("list_phrases", { ...search, cursor: first.nextCursor, sort: "added_asc" })).isError).toBe(true);
});

it("keeps the public AI guide in sync with all tools and its first read-only request", async () => {
  const { rpc } = await connect("guide-examples", true);
  const { tools } = await rpc("tools/list");
  const names = (tools as { name: string }[]).map(tool => tool.name);
  expect(names.sort()).toEqual(Object.values({ ...vocabularyFeatures, ...exampleFeatures }).flat().sort());

  const { call } = await connect("guide-reader");
  const count = async () => (await call("get_vocabulary_stats", {})).structuredContent;
  expect(await count()).toMatchObject({ total: 0 });
  await call("add_phrases", { phrases: [{ text: "fine", translation: "штраф" }] });
  expect(await count()).toMatchObject({ total: 1 });
});

it("keeps example access opt-in and scoped to the current learner, card and provider", async () => {
  const subject = "example-reader";
  const old = await connect(subject);
  const { call, rpc } = await connect(subject, true);
  const peer = await connect("example-peer", true);
  const tools = ["list_examples", "save_example", "delete_example"];
  const names = async (client: typeof rpc) => ((await client("tools/list")).tools as { name: string }[]).map(t => t.name);
  expect(await names(rpc)).toEqual(expect.arrayContaining(tools));
  for (const name of tools) expect(await names(old.rpc)).not.toContain(name);
  const phraseId = "a01";
  const audio = { phraseId, provider: "tatoeba", externalId: "12345", caption: "Tell him!", metadata: {
    author: "Speaker", license: "CC BY", sentenceId: "301", attributionUrl: "https://tatoeba.org/en/sentences/show/301",
  } };
  expect((await call("save_example", audio)).isError).toBe(true);
  for (const client of [call, peer.call]) {
    await client("add_phrases", { phrases: [{ text: "tell him", translation: "тест" }] });
    await client("add_phrases", { phrases: [{ text: "did you", translation: "второй" }] });
  }
  expect((await old.call("save_example", audio)).isError).toBe(true);
  expect((await old.call("list_examples", { phraseId })).isError).toBe(true);
  const before = (await call("get_phrase", { phraseId })).structuredContent as object;
  for (const invalid of [{ externalId: "bad" }, { externalId: "0" }, { metadata: { attributionUrl: "bad" } },
    { provider: "youtube" }, { accent: "uk" }]) expect((await call("save_example", { ...audio, ...invalid })).isError).toBe(true);
  const saved = (await call("save_example", audio)).structuredContent as { example: { exampleId: string } };
  expect(saved).toMatchObject({ created: true, example: { ...audio, query: "tell him", exampleId: expect.any(String) } });
  const { exampleId } = saved.example;
  const duplicate = await call("save_example", { ...audio, caption: "must not replace" });
  expect(duplicate.structuredContent).toMatchObject({ created: false, example: saved.example });
  const clip = { phraseId, provider: "youglish", externalId: "videoTest01", query: "tell him", accent: "us" };
  expect((await call("save_example", clip)).structuredContent).toMatchObject({ created: true, example: clip });
  expect((await call("get_phrase", { phraseId })).structuredContent).toMatchObject({ ...before, exampleCount: 2 });
  expect((await peer.call("list_examples", {})).structuredContent).toMatchObject({ examples: [] });
  const first = (await call("list_examples", { limit: 1 })).structuredContent as { nextCursor: object; examples: object[] };
  const last = (await call("list_examples", { cursor: first.nextCursor })).structuredContent as { examples: object[] };
  expect(first).toMatchObject({ hasMore: true });
  expect(last).toMatchObject({ hasMore: false, nextCursor: null });
  expect([...first.examples, ...last.examples]).toContainEqual(saved.example);
  expect(first.examples).not.toEqual(last.examples);
  expect((await call("list_examples", { cursor: first.nextCursor, phraseId })).isError).toBe(true);
  expect((await call("list_examples", { provider: "tatoeba", phraseId })).structuredContent)
    .toMatchObject({ examples: [saved.example] });
  const remove = { phraseId, exampleId };
  expect((await peer.call("delete_example", remove)).isError).toBe(true);
  expect((await old.call("delete_example", remove)).isError).toBe(true);
  expect((await call("delete_example", { ...remove, phraseId: "a07" })).isError).toBe(true);
  expect((await call("delete_example", remove)).structuredContent).toMatchObject({ deleted: true });
  expect((await call("delete_example", remove)).isError).toBe(true);
  expect((await call("get_phrase", { phraseId })).structuredContent).toMatchObject({ ...before, exampleCount: 1 });
});

it("builds direct and widget links for providers, accents and exact saved examples", async () => {
  const subject = "start-saved";
  const { call } = await connect(subject, true);
  const old = await connect(subject);
  const peer = await connect("start-peer", true);
  const phraseId = "a01";
  const launch = async (input: object) => {
    const response = await call("start_listening_practice", input);
    const { url } = response.structuredContent as { url: string };
    expect(JSON.stringify(response.content)).toContain(url);
    return new URL(url).searchParams;
  };
  for (const accent of ["us", "uk", "aus", "all"]) {
    const params = await launch({ text: "bank", accent });
    expect(Object.fromEntries(params)).toMatchObject({ phrase: "bank", play: "1", accent, provider: "youglish" });
  }
  expect((await launch({ text: "bank", provider: "tatoeba" })).get("provider")).toBe("tatoeba");
  expect((await call("get_vocabulary_stats", {})).structuredContent).toMatchObject({ total: 0 });
  for (const client of [call, peer.call]) {
    await client("add_phrases", { phrases: [{ text: "tell him", translation: "тест" }] });
    await client("add_phrases", { phrases: [{ text: "did you", translation: "другой" }] });
  }
  expect((await call("start_listening_practice", { phraseId, saved: true })).isError).toBe(true);
  const saved = await call("save_example", { phraseId, provider: "tatoeba", externalId: "12345", caption: "Private caption" });
  const { exampleId } = (saved.structuredContent as {example: {exampleId:string}}).example;
  const target = { phraseId, exampleId };
  const params = await launch(target);
  expect(Object.fromEntries(params)).toEqual({ phrase: "tell him", phraseId, play: "1", provider: "tatoeba", saved: "1", exampleId, study: "en" });
  expect((await launch({ phraseId, saved: true })).get("provider")).toBe("tatoeba");
  expect((await launch({ phraseId, saved: false })).get("saved")).toBe("0");
  for (const input of [{ text: "bank", saved: true }, { text: "bank", exampleId }, { text: "bank", phraseId },
    { ...target, provider: "youglish" }, { ...target, saved: false }, { ...target, phraseId: "a07" },
    { text: "bank", provider: "tatoeba", accent: "uk" }]) {
    expect((await call("start_listening_practice", input)).isError).toBe(true);
  }
  expect((await old.call("start_listening_practice", target)).isError).toBe(true);
  expect((await peer.call("start_listening_practice", target)).isError).toBe(true);
  await call("delete_example", target);
  expect((await call("start_listening_practice", target)).isError).toBe(true);
});

it("rechecks the plan for an existing OAuth bearer after launch", async () => {
  const { access_token } = await connect("downgraded");
  const response = await worker.fetch(new Request(resource, {
    method: "POST", headers: { authorization: "Bearer " + access_token,
      "content-type": "application/json", accept: "application/json, text/event-stream" },
    body: JSON.stringify({ jsonrpc: "2.0", method: "tools/list", params: {}, id: 1 }),
  }), { ...env, BILLING_MODE: "enforce" } as Env, createExecutionContext());
  expect(response.status).toBe(403);
});

it("shows the plan requirement before granting MCP access", async () => {
  const { path, cookie } = await consent("mcp-not-entitled");
  const response = await worker.fetch(new Request(origin + path, { headers: { cookie } }),
    { ...env, BILLING_MODE: "enforce" } as Env, createExecutionContext());
  expect(response.status).toBe(403);
  expect(await response.text()).toContain("Core");
});

it("the German connector uses the same account with a separate vocabulary", async () => {
  const { access_token, call } = await connect("bilingual");
  const transport = new StreamableHTTPClientTransport(new URL(resource + "?study=de"), {
    requestInit: { headers: { authorization: "Bearer " + access_token } },
    fetch: async (url, init) => send(String(url), init),
  });
  const german = new Client({ name: "test", version: "1" });
  try {
    await german.connect(transport);
    expect(german.getInstructions()).toContain("Deutsch");
    const { tools } = await german.listTools();
    expect(tools.map(tool => tool.name)).toEqual(expect.arrayContaining(["list_catalog", "add_catalog_phrase"]));
    expect(JSON.stringify(tools)).not.toMatch(/YouGlish accent|connected speech|\bIPA\b|\bmechanism\b/iu);
    const catalog = tools.find(tool => tool.name === "list_catalog")!;
    expect(catalog.inputSchema.properties).not.toHaveProperty("format");
    const added = await german.callTool({ name: "add_phrases", arguments: {
      phrases: [{ text: "Gift", translation: "яд" }],
    } });
    expect(added.structuredContent).toMatchObject({ added: 1 });
    expect((await call("list_phrases", {})).structuredContent).toMatchObject({ entries: [] });
    expect((await call("add_phrases", { phrases: [{ text: "gift", translation: "подарок" }] })).structuredContent)
      .toMatchObject({ added: 1 });
    expect((await german.callTool({ name: "list_phrases" })).structuredContent)
      .toMatchObject({ entries: [{ text: "Gift", translation: "яд" }] });
    const list = (args: Record<string, unknown>) => german.callTool({ name: "list_catalog", arguments: args });
    const first = (await list({ limit: 1 })).structuredContent as { nextCursor: unknown };
    expect(first).toMatchObject({
      entries: [{ phraseId: "de-001", text: "Guten Morgen", category: "unsaved" }], hasMore: true,
    });
    expect((await list({ cursor: first.nextCursor, limit: 1 })).structuredContent)
      .toMatchObject({ entries: [{ phraseId: "de-002", text: "Vielen Dank" }] });
    expect((await list({ query: "ICH WEIẞ NICHT" })).structuredContent)
      .toMatchObject({ entries: [{ text: "Ich weiß nicht" }] });
    expect((await list({ query: "tell him" })).structuredContent).toMatchObject({ entries: [] });
    const save = (phraseId: string) => german.callTool({ name: "add_catalog_phrase", arguments: { phraseId } });
    expect((await save("a01")).isError).toBe(true);
    expect((await call("add_catalog_phrase", { phraseId: "de-001" })).isError).toBe(true);
    expect((await save("de-001")).structuredContent).toMatchObject({ added: true });
    expect((await save("de-001")).structuredContent).toMatchObject({ added: false });
    expect((await list({ category: "saved" })).structuredContent)
      .toMatchObject({ entries: [{ phraseId: "de-001", category: "to_learn" }] });
    expect((await german.callTool({ name: "list_phrases", arguments: { sourceType: "catalog" } })).structuredContent)
      .toMatchObject({ entries: [{ phraseId: "de-001", text: "Guten Morgen" }] });
    expect((await call("list_phrases", { sourceType: "catalog" })).structuredContent).toMatchObject({ entries: [] });
    const practice = await german.callTool({ name: "start_listening_practice", arguments: { text: "die Tür" } });
    expect(practice.structuredContent).toMatchObject({ url: expect.stringContaining("study=de") });
  } finally {
    await german.close();
  }
});

it("accepts a connector that authorizes with its full German endpoint", async () => {
  const { rpc } = await connect("german-endpoint", false, resource + "?study=de");
  const reply = await rpc("initialize", { protocolVersion: "2025-11-25", capabilities: {},
    clientInfo: { name: "test", version: "1" } });
  expect(reply.instructions).toContain("Deutsch");
});

it("checks each German MCP request against its OAuth subject after a rollout change", async () => {
  const { access_token } = await connect("mcp-trial");
  const invoke = (flag: string, owner: string) => worker.fetch(new Request(resource + "?study=de", {
    method: "POST",
    headers: { authorization: "Bearer " + access_token,
      "content-type": "application/json", accept: "application/json, text/event-stream" },
    body: JSON.stringify({ jsonrpc: "2.0", method: "tools/list", params: {}, id: 1 }),
  }), { ...env, STUDY_DE: flag, BILLING_ADMIN_ID_SHA256: createHash("sha256").update(owner).digest("hex") } as Env,
  createExecutionContext());
  expect((await invoke("owner", "mcp-trial")).status).toBe(200);
  expect((await invoke("owner", "other")).status).toBe(503);
  expect((await invoke("off", "mcp-trial")).status).toBe(503);
});
