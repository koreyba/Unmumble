/// <reference types="@cloudflare/vitest-plugin/types" />
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import { env } from "cloudflare:workers";
import { applyD1Migrations, type D1Migration } from "cloudflare:test";
import { beforeAll, expect, it } from "vitest";
import { catalogTools } from "../../lib/agent-tools/catalog";
import { registerTools } from "../../lib/mcp/server";

const db = env.DB;
beforeAll(async () => {
  await applyD1Migrations(db, (env as Env & { TEST_MIGRATIONS: D1Migration[] }).TEST_MIGRATIONS);
  await db.batch([
    db.prepare("INSERT INTO users (id, created_at, updated_at) VALUES ('alice', 0, 0), ('bob', 0, 0), ('reader', 0, 0)"),
    db.prepare(`INSERT INTO phrases (id, text, pattern, source_type, owner_id, created_at, updated_at)
      VALUES ('personal', 'tell him', '', 'custom', 'alice', 0, 0)`),
    db.prepare(`INSERT INTO phrase_progress (user_id, phrase_id, status, created_at, updated_at)
      VALUES ('alice','personal','learnt',0,0), ('bob','a01','learned',0,0), ('alice','a05','pick',0,0)`),
    db.prepare("UPDATE catalog_phrase_analysis SET active = 0 WHERE phrase_id = 'a04'"),
  ]);
});

async function call(name: string, args: object, subject = "alice") {
  const server = new McpServer({ name: "test", version: "1" });
  registerTools(server, catalogTools({ db, user: { subject, email: `${subject}@example.org`, name: subject } }));
  const transport = new WebStandardStreamableHTTPServerTransport({
    sessionIdGenerator: undefined, enableJsonResponse: true,
  });
  await server.connect(transport);
  try {
    const response = await transport.handleRequest(new Request("https://example.org/mcp", {
      method: "POST", headers: { "content-type": "application/json", accept: "application/json, text/event-stream" },
      body: JSON.stringify({ jsonrpc: "2.0", method: "tools/call", params: { name, arguments: args }, id: 1 }),
    }));
    const { result } = await response.json<{ result: { isError?: boolean; structuredContent?: Record<string, unknown> } }>();
    return result;
  } finally {
    await server.close();
  }
}

async function list(args: object, subject = "reader") {
  const response = await call("list_catalog", args, subject);
  expect(response.isError).not.toBe(true);
  return response.structuredContent!;
}

it("pages active cards in catalog order, binds cursors to filters and shows only my progress", async () => {
  const filters = { format: "atom", mechanism: "elision", category: "unsaved" };
  const page = await list({ ...filters, limit: 1 });
  expect(page).toMatchObject({
    entries: [{ phraseId: "a01", text: "tell him", category: "unsaved",
      analysis: { kind: "atom", rank: 1, pattern: "[tell him]", ipa: "tɛlɪm", mechanisms: ["elision"] } }],
    hasMore: true,
  });
  const cursor = page.nextCursor;
  expect(await list({ ...filters, cursor })).toMatchObject({
    entries: [{ phraseId: "a02" }, { phraseId: "a03" }], hasMore: false, nextCursor: null,
  });
  for (const change of [{ query: "him" }, { format: "stack" }, { mechanism: "linking" }, { category: "saved" }]) {
    expect((await call("list_catalog", { ...filters, cursor, ...change })).isError).toBe(true);
  }
  expect(await list({ category: "learned" }, "bob")).toMatchObject({ entries: [{ phraseId: "a01", category: "learned" }] });
  expect(await list({ category: "saved" })).toMatchObject({ entries: [] });
});

it("searches words, patterns and IPA literally without saving a card", async () => {
  for (const query of ["TELL HIM", "[tell him]", "tɛlɪm"]) {
    expect(await list({ query, format: "atom" })).toMatchObject({ entries: [{ phraseId: "a01" }] });
  }
  for (const query of ["%", "_", "I can see"]) {
    expect(await list({ query, format: "atom" })).toMatchObject({ entries: [] });
  }
  expect(await list({ format: "lexicon", query: "going to", limit: 1 }))
    .toMatchObject({ entries: [{ phraseId: "l01", text: "gonna", analysis: { alternateQuery: "going to" } }] });
  expect(await db.prepare("SELECT COUNT(*) AS n FROM phrase_progress WHERE user_id = 'reader' AND phrase_id = 'a01'")
    .first("n")).toBe(0);
});

it("continues across format boundaries and returns each active catalog ID once", async () => {
  const { results } = await db.prepare(`
    SELECT a.phrase_id FROM catalog_phrase_analysis a JOIN phrases p ON p.id = a.phrase_id
    WHERE a.active = 1 AND p.learning_language = 'en'
    ORDER BY CASE kind WHEN 'atom' THEN 1 WHEN 'lexicon' THEN 2 ELSE 3 END, rank, phrase_id
  `).all<{ phrase_id: string }>();
  const ids: string[] = [];
  let cursor: unknown;
  do {
    const page = await list({ cursor });
    const entries = page.entries as { phraseId: string }[];
    expect(entries.length).toBeLessThanOrEqual(20);
    ids.push(...entries.map(entry => entry.phraseId));
    cursor = page.nextCursor;
    expect(ids.length).toBeLessThanOrEqual(results.length);
  } while (cursor);
  expect(ids).toEqual(results.map(row => row.phrase_id));
});

it("adds by exact catalog ID only for a different translation without moving existing progress", async () => {
  const add = (category: string) => call("add_catalog_phrase", { phraseId: "a01", category });
  const progress = () => db.prepare("SELECT * FROM phrase_progress ORDER BY user_id, phrase_id").all();
  const original = (await progress()).results;
  expect((await add("learning")).isError).toBe(true);
  expect((await progress()).results).toEqual(original);
  await db.prepare("UPDATE phrases SET translation = 'скажи ему' WHERE id = 'personal'").run();
  expect((await add("learning")).structuredContent).toMatchObject({ added: true, phraseId: "a01", category: "learning" });
  const saved = (await progress()).results;
  expect(saved).toHaveLength(original.length + 1);
  expect(saved).toEqual(expect.arrayContaining(original));
  expect((await add("learned")).structuredContent).toMatchObject({ added: false, phraseId: "a01", category: "learning" });
  expect((await progress()).results).toEqual(saved);
  expect(await list({ category: "learning" }, "alice")).toMatchObject({ entries: [{ phraseId: "a01", category: "learning" }] });
});

it("restores pick rows, defaults to to_learn and rejects inactive, unknown and personal IDs", async () => {
  for (const phraseId of ["a04", "missing", "personal", "preset-6"]) {
    expect((await call("add_catalog_phrase", { phraseId })).isError).toBe(true);
  }
  expect((await call("add_catalog_phrase", { phraseId: "a05" })).structuredContent)
    .toMatchObject({ added: true, category: "to_learn", phraseId: "a05" });
  expect(await db.prepare("SELECT status FROM phrase_progress WHERE user_id = 'alice' AND phrase_id = 'a05'")
    .first("status")).toBe("to_learn");
});
