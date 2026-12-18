/// <reference types="@cloudflare/vitest-plugin/types" />
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { env } from "cloudflare:workers";
import { applyD1Migrations, createExecutionContext, type D1Migration } from "cloudflare:test";
import { beforeAll, expect, it, vi } from "vitest";
import { appSessionCookie, issueAppSession } from "../../lib/app-session";
import { d1AppSessionStore } from "../../lib/d1-app-sessions";
import { guestLoginRedirect } from "../../lib/guest-access";
import { ensureUser } from "../../lib/auth";
import { editPracticePhrase, readPracticePhrase } from "../../lib/vocabulary/edit-practice-phrase";
import { createVocabularyRepository } from "../../lib/vocabulary/repository";
import worker from "../../worker/index";

vi.mock("vinext/server/app-router-entry", () => ({ default: { fetch: () => new Response("app") } }));
const origin = "https://unmumble.online";
const resource = origin + "/mcp";
const redirect = "https://client.example/callback";
const verifier = "a".repeat(64);

beforeAll(async () => {
  await applyD1Migrations(env.DB, (env as Env & { TEST_MIGRATIONS: D1Migration[] }).TEST_MIGRATIONS);
});

function send(path: string, init?: RequestInit) {
  return worker.fetch(new Request(new URL(path, origin), init), env, createExecutionContext());
}

async function consent(subject: string) {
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
    client_id, redirect_uri: redirect, resource, response_type: "code", state: "roundtrip",
    code_challenge_method: "S256", code_challenge: Buffer.from(hash).toString("base64url"),
  });
  const page = await send(path, { headers: { cookie } });
  expect(page.status).toBe(200);
  expect(page.headers.get("referrer-policy")).toBe("same-origin");
  const html = await page.text();
  expect(html).toContain("client.example");
  const handle = html.match(/name="handle" value="([^"]+)"/)?.[1];
  expect(handle).toBeTruthy();
  const binding = page.headers.get("set-cookie")!.split(";")[0];
  function decide(decision: string, from = origin) {
    return send("/oauth/authorize", {
      method: "POST", headers: { origin: from, cookie: cookie + "; " + binding },
      body: new URLSearchParams({ handle: handle!, decision, subject }),
    });
  }
  return { decide, client_id, path };
}

async function connect(subject: string) {
  const { decide, client_id } = await consent(subject);
  const approved = await decide("allow");
  expect(approved.status).toBe(303);
  const callback = new URL(approved.headers.get("location")!);
  expect(callback.searchParams.get("state")).toBe("roundtrip");
  const result = await send("/oauth/token", { method: "POST", body: new URLSearchParams({
    client_id, code: callback.searchParams.get("code")!, redirect_uri: redirect,
    code_verifier: verifier, grant_type: "authorization_code", resource,
  }) });
  expect(result.status).toBe(200);
  const { access_token } = await result.json<{ access_token: string }>();
  async function rpc(method: string, params: object = {}) {
    const response = await send("/mcp", {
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
  const first = (await call("search_phrases", args)).structuredContent as { nextCursor: object };
  expect(first).toMatchObject({ entries: [{ text: "fresh", category: "learning" }], hasMore: true });
  const cursor = first.nextCursor;
  for (const change of [{ query: "air" }, { category: "learned" }, { cursor: { ...cursor, addedAt: "invalid" } }]) {
    expect((await call("search_phrases", { ...args, cursor, ...change })).isError).toBe(true);
  }
  const next = await call("search_phrases", { ...args, limit: 2, cursor });
  expect(next.structuredContent).toMatchObject({ hasMore: false, nextCursor: null,
    entries: expect.arrayContaining(phrases.slice(1).map(({ text }) => expect.objectContaining({ text }))) });
  expect((await call("search_phrases", { query: "fresh", category: "learned" })).structuredContent)
    .toMatchObject({ entries: [{ text: "fresh air" }] });
});

it("searches 240 Unicode characters without truncating the query or treating it as a wildcard", async () => {
  const { call, rpc } = await connect("long-search");
  const text = "a".repeat(239) + "b";
  const query = "я".repeat(237) + "%_🚀";
  const translation = "before " + query + " after";
  const added = await call("add_phrases", { phrases: [{ text, translation }] });
  expect(added.structuredContent).toMatchObject({ added: 1 });
  for (const value of [query, text.toUpperCase()]) {
    const result = await call("search_phrases", { query: value });
    expect(result.structuredContent).toMatchObject({ entries: [{ text, meanings: [{ translation }] }] });
    expect((await call("search_phrases", { query: value + "x" })).isError).toBe(true);
  }
  for (const value of ["a".repeat(240), "%".repeat(240), "я".repeat(237) + "%x🚀"]) {
    expect((await call("search_phrases", { query: value })).structuredContent).toMatchObject({ entries: [] });
  }
  expect((await rpc("tools/list")).tools).toContainEqual(expect.objectContaining({
    name: "search_phrases",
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
  const found = await call("search_phrases", { query: "взлететь" });
  expect(found.structuredContent).toMatchObject({ entries: [{ text: "take off", category: "to_learn" }] });
  const { phraseId, meanings } = (found.structuredContent as {
    entries: { phraseId: string; meanings: { id: string }[] }[];
  }).entries[0];
  const changes = { phraseId, meaningId: meanings[0].id, translation: "снять", context: "coat" };
  expect((await other.call("list_phrases", {})).structuredContent).toMatchObject({ entries: [] });
  expect((await other.call("get_phrase", { phraseId })).isError).toBe(true);
  expect((await other.call("get_vocabulary_stats", {})).structuredContent).toMatchObject({ total: 0 });
  expect((await call("get_phrase", { phraseId })).structuredContent).toMatchObject({
    phraseId, text: "take off", category: "to_learn", activeMeaningId: meanings[0].id,
    translation: "взлететь", context: "plane", exampleCount: 0, meaningCount: 1, analysis: null,
    hasMore: false, nextCursor: null,
  });
  expect((await other.call("update_phrases", changes)).isError).toBe(true);
  for (const [tool, args] of [["delete_phrases", {}], ["move_phrases", { category: "learning" }]] as const) {
    expect((await other.call(tool, { phraseIds: [phraseId], ...args })).isError).toBe(true);
  }
  expect((await call("update_phrases", changes)).structuredContent)
    .toMatchObject({ meanings: [{ translation: "снять", context: "coat" }] });
  expect((await call("update_phrases", { phraseId, text: "take it off" })).structuredContent)
    .toMatchObject({ text: "take it off" });
  expect((await call("delete_phrases", { phraseIds: [phraseId] })).isError).toBeFalsy();
  expect((await call("list_phrases", {})).structuredContent).toMatchObject({ entries: [] });
});

it("plays unsaved text without adding it until an explicit add_phrases call", async () => {
  const { call } = await connect("listen-only");
  const phrase = "C++ & C#";
  const result = await call("start_practice", { text: `  ${phrase}  ` });
  const url = origin + "/trainer?phrase=C%2B%2B+%26+C%23&play=1";
  expect(result.structuredContent).toEqual({ phrase, url });
  expect(result.content).toEqual([{ type: "text", text: `[Practice in Unmumble](${url})` }]);
  expect((await call("list_phrases", {})).structuredContent).toMatchObject({ entries: [] });

  const saved = await call("add_phrases", { phrases: [{ text: phrase, translation: "Языки программирования" }] });
  expect(saved.structuredContent).toMatchObject({ added: 1, existing: 0, failed: 0 });
  expect((await call("list_phrases", {})).structuredContent).toMatchObject({ entries: [{ text: phrase }] });
});

it("selects, hides, restores and deletes a specific meaning with fresh versions and no implicit translation", async () => {
  const { call } = await connect("select-owner");
  const other = await connect("select-other");
  const text = "translation sample bank";
  const phrases = [{ text, translation: "берег", context: "river" }, { text, translation: "банк", context: "account" }];
  const saved = await call("add_phrases", { category: "learning", phrases });
  const { phraseId } = (saved.structuredContent as { rows: { phraseId: string }[] }).rows[0];
  const read = async () => (await call("get_phrase", { phraseId })).structuredContent as {
    activeVersion: string; meanings: { id: string; version: string; translation: string }[];
  };
  const initial = await read();
  const target = (card: typeof initial, translation: string) => {
    const item = card.meanings.find(m => m.translation === translation)!;
    return { phraseId, meaningId: item.id, version: item.version };
  };
  const bank = target(initial, "банк");
  expect((await other.call("delete_meaning", bank)).isError).toBe(true);
  expect((await other.call("select_meaning", bank)).isError).toBe(true);
  expect((await other.call("hide_translation", { phraseId, activeVersion: initial.activeVersion })).isError).toBe(true);
  expect((await call("delete_meaning", { phraseId, meaningId: bank.meaningId })).isError).toBe(true);
  expect((await call("select_meaning", bank)).structuredContent)
    .toMatchObject({ activeMeaningId: bank.meaningId, category: "learning", translation: "банк", context: "account" });
  expect((await call("delete_meaning", bank)).isError).toBe(true);
  expect((await call("hide_translation", { phraseId, activeVersion: initial.activeVersion })).isError).toBe(true);
  const selected = await read();
  expect((await call("hide_translation", { phraseId, activeVersion: selected.activeVersion })).structuredContent)
    .toMatchObject({ activeMeaningId: null, translation: "", meaningCount: 2 });
  const translate = vi.spyOn(globalThis, "fetch");
  try {
    await call("add_phrases", { phrases: [{ text, context: "another sentence" }] });
    expect(translate).not.toHaveBeenCalled();
  } finally {
    translate.mockRestore();
  }
  const hidden = await read();
  expect(hidden).toMatchObject({ activeMeaningId: null, translation: "", meaningCount: 2 });
  expect((await call("select_meaning", target(hidden, "берег"))).structuredContent)
    .toMatchObject({ translation: "берег", context: "river", meaningCount: 2 });
  const remove = target(await read(), "берег");
  expect((await call("delete_meaning", remove)).structuredContent).toMatchObject({
    category: "learning", activeMeaningId: null, translation: "", meaningCount: 1, meanings: [{ id: bank.meaningId }],
  });
  expect((await call("delete_meaning", remove)).isError).toBe(true);
  expect((await call("search_phrases", { query: "берег" })).structuredContent).toMatchObject({ entries: [] });
  expect((await call("get_vocabulary_stats", {})).structuredContent).toMatchObject({ total: 1, byCategory: { learning: 1 } });
});

it("separates actions for client approvals and exposes the practice widget and URL", async () => {
  const { call, rpc } = await connect("practice");
  const { tools } = await rpc("tools/list");
  expect(tools).toMatchObject(expect.arrayContaining([
    expect.objectContaining({ name: "delete_phrases", annotations: expect.objectContaining({ destructiveHint: true }) }),
    expect.objectContaining({ name: "list_phrases", annotations: expect.objectContaining({ readOnlyHint: true }) }),
    expect.objectContaining({ name: "get_phrase", annotations: expect.objectContaining({ readOnlyHint: true }) }),
    expect.objectContaining({ name: "get_vocabulary_stats", annotations: expect.objectContaining({ readOnlyHint: true }) }),
    ...["select_meaning", "hide_translation"].map(name => expect.objectContaining({
      name, annotations: expect.objectContaining({ readOnlyHint: false, destructiveHint: false }),
    })),
    expect.objectContaining({ name: "delete_meaning", annotations: expect.objectContaining({ destructiveHint: true }) }),
  ]));
  const result = await call("start_practice", { text: "rock & roll?" });
  expect(result.structuredContent).toMatchObject({ url: origin + "/trainer?phrase=rock+%26+roll%3F&play=1" });
  expect(JSON.stringify(result.content)).toContain("/trainer?phrase=");
  const uri = (tools as { name: string; _meta: { ui: { resourceUri: string } } }[])
    .find(tool => tool.name === "start_practice")!._meta.ui.resourceUri;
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
    expect(tools.tools).toHaveLength(12);
    const result = await client.callTool({ name: "start_practice", arguments: { text: "how are you" } });
    expect(result.structuredContent).toMatchObject({ url: resource.replace("/mcp", "/trainer?phrase=how+are+you&play=1") });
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
    expect((await call("start_practice", { phraseId })).structuredContent)
      .toMatchObject({ url: origin + "/trainer?phrase=something&phraseId=" + phraseId + "&play=1" });
    expect((await call("search_phrases", { query: "etwas" })).structuredContent)
      .toMatchObject({ entries: [{ phraseId, meanings: [{ translation: "etwas" }] }] });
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

it.each([true, false])("preserves both senses of a word across contexts (same import: %s)", async sameImport => {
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
        .toMatchObject({ added: 1, existing: 1, failed: 0 });
    } else {
      await call("add_phrases", { phrases: [first] });
      await call("add_phrases", { phrases: [second] });
    }
    await call("add_phrases", { phrases: [second, first] });
    expect(translate).toHaveBeenCalledTimes(2);
    const requests = translate.mock.calls.map(([, init]) => JSON.parse(String(init?.body)));
    expect(requests).toEqual(expect.arrayContaining([river, account].map(context =>
      expect.objectContaining({ text: ["bank"], context }))));
    expect((await call("list_phrases", {})).structuredContent).toMatchObject({
      entries: [{ meaningCount: 2, meanings: expect.arrayContaining([
        expect.objectContaining({ translation: "берег", context: river }),
        expect.objectContaining({ translation: "банк", context: account }),
      ]) }],
    });
  } finally {
    translate.mockRestore();
    vi.unstubAllEnvs();
  }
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
    .toMatchObject({ entries: [{ meaningCount: 1, meanings: [{ context: account }] }] });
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
    expect((await call("list_phrases", {})).structuredContent).toMatchObject({ entries: [{ meaningCount: 0 }] });
    expect(await readPracticePhrase(env.DB, subject, id)).toMatchObject({ translation: "", practice_meaning_id: "" });
    expect((await call("get_phrase", { phraseId: id })).structuredContent)
      .toMatchObject({ translation: "", activeMeaningId: null, meanings: [], meaningCount: 0 });
  } finally {
    translate.mockRestore();
    vi.unstubAllEnvs();
  }
});

it("returns the matching meaning ID beyond the first seven so the learner can edit it", async () => {
  const subject = "many-meanings";
  const { call } = await connect(subject);
  const text = "sample audit phrase";
  const report = await call("add_phrases", { phrases: [{ text, translation: "first" }] });
  const phraseId = (report.structuredContent as { rows: { phraseId: string }[] }).rows[0].phraseId;
  const repo = createVocabularyRepository(env.DB);
  for (let i = 2; i <= 51; i++) await repo.addMeaning(subject, { phraseId, translation: "meaning-" + i });
  const all = await env.DB.prepare("SELECT id, translation FROM phrase_meanings WHERE user_id = ? AND phrase_id = ? ORDER BY created_at, id")
    .bind(subject, phraseId).all<{ id: string; translation: string }>();
  let cursor: object | null = null;
  let lastVersion = "";
  for (const offset of [0, 20, 40]) {
    const response = await call("get_phrase", { phraseId, ...(cursor && { cursor }) });
    const page = response.structuredContent as { nextCursor: object | null; meanings: { version: string }[] };
    lastVersion = page.meanings.at(-1)!.version;
    expect(page).toMatchObject({ meaningCount: 51, hasMore: offset < 40, meanings: all.results.slice(offset, offset + 20) });
    cursor = page.nextCursor;
    if (cursor) expect((await call("get_phrase", { phraseId, cursor: { ...cursor, phraseId: "other" } })).isError).toBe(true);
  }
  expect(cursor).toBeNull();
  const last = all.results[50];
  expect((await call("select_meaning", { phraseId, meaningId: last.id, version: lastVersion })).structuredContent)
    .toMatchObject({ activeMeaningId: last.id, translation: last.translation, meaningCount: 51 });
  for (const index of [7, 50]) {
    const target = all.results[index];
    const found = await call("search_phrases", { query: target.translation });
    expect(found.structuredContent).toMatchObject({
      entries: [{ phraseId, meaningCount: 51, meanings: expect.arrayContaining([expect.objectContaining(target)]) }],
    });
    const updated = await call("update_phrases", { phraseId, meaningId: target.id, translation: "edited-" + index });
    expect(updated.isError).toBeFalsy();
    expect((await repo.getEntryForMeaning(subject, target.id))?.selectedMeaning.translation).toBe("edited-" + index);
  }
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
    expect((await call("list_phrases", {})).structuredContent).toMatchObject({ entries: [{ meaningCount: 0 }] });
    expect(await readPracticePhrase(env.DB, subject, id)).toMatchObject({ translation: "", practice_meaning_id: "" });
  } finally {
    translate.mockRestore();
    vi.unstubAllEnvs();
  }
});
