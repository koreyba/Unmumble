import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { z } from "zod";

import {
  APP_SESSION_COOKIE,
  hashAppSessionToken,
  resolveAppSession,
} from "../lib/app-session.ts";
import { createChatWithVocabularyOpening } from "../lib/ai-chat/chat-creation.ts";
import { createAiChatRepository } from "../lib/ai-chat/repository.ts";
import { prepareAiChatGeneration } from "../lib/ai-chat/service.ts";
import {
  createAiChatToolTraceRepository,
} from "../lib/ai-chat/tool-trace.ts";
import { AI_CHAT_MAX_TOOL_CALLS_PER_TURN, createAiChatTools } from "../lib/ai-chat/tools.ts";
import { d1AppSessionStore } from "../lib/d1-app-sessions.ts";
import { createVocabularyRepository } from "../lib/vocabulary/repository.ts";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
// https://developers.cloudflare.com/d1/platform/limits/ — a batch counts as one query,
// so the statement counts below are an upper bound for the queries of one invocation.
const D1_FREE_QUERIES_PER_INVOCATION = 1_000;
const SESSION_TOKEN = "a".repeat(43);
const USER = {
  subject: "user-a",
  email: "a@example.com",
  name: "A",
};

class CountingSQLiteD1Statement {
  constructor(database, sql, bindings = [], statements) {
    this.database = database;
    this.sql = sql;
    this.bindings = bindings;
    this.statements = statements;
  }

  bind(...bindings) {
    return new CountingSQLiteD1Statement(
      this.database,
      this.sql,
      bindings,
      this.statements,
    );
  }

  execute() {
    this.statements.push(this.sql);
    const statement = this.database.prepare(this.sql);
    if (statement.columns().length > 0) {
      return { results: statement.all(...this.bindings), success: true, meta: {} };
    }
    const result = statement.run(...this.bindings);
    return {
      results: [],
      success: true,
      meta: { changes: Number(result.changes) },
    };
  }

  async first() {
    this.statements.push(this.sql);
    return this.database.prepare(this.sql).get(...this.bindings) || null;
  }

  async all() {
    this.statements.push(this.sql);
    return {
      results: this.database.prepare(this.sql).all(...this.bindings),
      success: true,
      meta: {},
    };
  }

  async run() {
    return this.execute();
  }
}

class CountingSQLiteD1Database {
  constructor(database) {
    this.database = database;
    this.statements = [];
    this.throwAfterNextBatchCommit = false;
  }

  get statementCount() {
    return this.statements.length;
  }

  resetStatementCount() {
    this.statements.length = 0;
  }

  prepare(sql) {
    return new CountingSQLiteD1Statement(this.database, sql, [], this.statements);
  }

  async batch(statements) {
    this.database.exec("BEGIN IMMEDIATE");
    let results;
    try {
      results = statements.map((statement) => statement.execute());
      this.database.exec("COMMIT");
    } catch (error) {
      this.database.exec("ROLLBACK");
      throw error;
    }
    if (this.throwAfterNextBatchCommit) {
      this.throwAfterNextBatchCommit = false;
      throw new Error("Simulated ambiguous response after D1 batch commit.");
    }
    return results;
  }
}

function applyMigrations(sqlite) {
  for (const migration of readdirSync(join(root, "drizzle"))
    .filter((name) => /^\d{4}_.+\.sql$/u.test(name))
    .sort()) {
    sqlite.exec(readFileSync(join(root, "drizzle", migration), "utf8"));
  }
}

async function createFixture() {
  const sqlite = new DatabaseSync(":memory:");
  sqlite.exec("PRAGMA foreign_keys = ON");
  applyMigrations(sqlite);
  sqlite.exec(`
    INSERT INTO users (id, email, display_name, created_at, updated_at)
    VALUES ('user-a', 'a@example.com', 'A',
      '2026-08-29T10:00:00.000Z', '2026-08-29T10:00:00.000Z');
    INSERT INTO ai_chats (id, user_id, title, explanation_language, created_at, updated_at)
    VALUES ('chat-a', 'user-a', '', 'ru',
      '2026-08-29T10:00:00.000Z', '2026-08-29T10:00:00.000Z');
  `);
  sqlite.prepare(`
    INSERT INTO app_sessions (token_hash, user_id, created_at, expires_at)
    VALUES (?, 'user-a', '2026-08-29T10:00:00.000Z', '2030-08-29T10:00:00.000Z')
  `).run(await hashAppSessionToken(SESSION_TOKEN));

  const database = new CountingSQLiteD1Database(sqlite);
  let id = 0;
  let timestamp = Date.parse("2026-08-29T10:00:01.000Z");
  const options = {
    createId: (kind) => `${kind}-budget-${++id}`,
    now: () => new Date(timestamp++).toISOString(),
  };
  return {
    chatRepository: createAiChatRepository(database, options),
    database,
    sqlite,
    toolTraceRepository: createAiChatToolTraceRepository(database, options),
    vocabularyRepository: createVocabularyRepository(database, options),
  };
}

/** Stands in for the shared list tool, whose module needs the Worker alias. */
function listPhrases(repository) {
  return {
    name: "list_phrases",
    description: "List saved cards.",
    annotations: { readOnlyHint: true },
    inputSchema: z.strictObject({ limit: z.number().int().optional() }),
    run: async ({ limit }) => ({ ok: true, data: await repository.listPage(USER.subject, { limit }) }),
  };
}

async function ensureUserOnColdPath(database) {
  const now = "2026-08-29T10:00:00.000Z";
  await database.prepare(`
    INSERT INTO users (id, email, display_name, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET
      email = excluded.email,
      display_name = excluded.display_name,
      updated_at = excluded.updated_at
    WHERE users.email <> excluded.email OR users.display_name <> excluded.display_name
  `).bind(USER.subject, USER.email, USER.name, now, now).run();
}

async function prepareGeneration(fixture, sharedTools) {
  let generationInput;
  const generation = await prepareAiChatGeneration({
    userId: USER.subject,
    chatId: "chat-a",
    message: { clientMessageId: "turn-budget", content: "Покажи последние десять слов." },
    serverConfig: { apiKey: "test", model: "test/model" },
    chatRepository: fixture.chatRepository,
    toolTraceRepository: fixture.toolTraceRepository,
    sharedTools,
  }, {
    createRuntime: () => ({
      ok: true,
      value: {
        model: {},
        provenance: { provider: "openrouter", model: "test/model" },
        timeoutMs: 20_000,
        maxOutputTokens: 800,
      },
    }),
    buildPrompt: () => ({ id: "unmumble.vocabulary-practice", version: "3", system: "system", messages: [] }),
    createTools: createAiChatTools,
    recordOperationalEvent() {},
    startGeneration(input) {
      generationInput = input;
      return { kind: "test-stream" };
    },
  });
  assert.equal(generation.ok, true);
  return generationInput;
}

async function runFullToolBudget({ terminal = "complete" } = {}) {
  const fixture = await createFixture();
  for (let index = 0; index < 10; index += 1) {
    const at = `2026-08-29T10:00:${String(index).padStart(2, "0")}.000Z`;
    fixture.sqlite.prepare(`
      INSERT INTO phrases (
        id, text, pattern, translation, context, source_type, owner_id, status, created_at, updated_at
      ) VALUES (?, ?, '', ?, '', 'custom', 'user-a', 'pick', ?, ?)
    `).run(`phrase-read-${index}`, `word ${index}`, `перевод ${index}`, at, at);
    fixture.sqlite.prepare(`
      INSERT INTO phrase_progress (user_id, phrase_id, status, created_at, updated_at)
      VALUES ('user-a', ?, 'to_learn', ?, ?)
    `).run(`phrase-read-${index}`, at, at);
    fixture.sqlite.prepare(`
      INSERT INTO phrase_meanings (
        id, user_id, phrase_id, translation, normalized_translation, context, created_at, updated_at
      ) VALUES (?, 'user-a', ?, ?, ?, '', ?, ?)
    `).run(`meaning-read-${index}`, `phrase-read-${index}`, `значение ${index}`, `значение ${index}`, at, at);
  }
  fixture.database.resetStatementCount();

  const resolved = await resolveAppSession(new Request("https://unmumble.online/", {
    headers: { Cookie: `${APP_SESSION_COOKIE}=${SESSION_TOKEN}` },
  }), d1AppSessionStore(fixture.database), {
    now: new Date("2026-08-29T10:00:00.000Z"),
  });
  assert.deepEqual(resolved, USER);
  await ensureUserOnColdPath(fixture.database);

  const generationInput = await prepareGeneration(fixture, [listPhrases(fixture.vocabularyRepository)]);
  const read = (toolCallId) => generationInput.tools.list_phrases.execute({ limit: 10 }, {
    toolCallId,
    messages: [],
    abortSignal: new AbortController().signal,
  });
  for (let index = 0; index < AI_CHAT_MAX_TOOL_CALLS_PER_TURN; index += 1) {
    const result = await read(`read-recent-${index}`);
    assert.equal(result.ok, true);
    assert.equal(result.entries.length, 10);
  }
  const countBeforeRejectedCall = fixture.database.statementCount;
  assert.equal((await read("over-budget-call")).error, "tool_rejected");
  assert.equal(fixture.database.statementCount, countBeforeRejectedCall);

  if (terminal === "failed") {
    // The response is lost after the batch, so the repository has to read the outcome back.
    fixture.database.throwAfterNextBatchCommit = true;
    await generationInput.repository.failPendingAssistant({
      assistantId: generationInput.pendingAssistant.id,
      errorCode: "provider_failed",
    });
  } else {
    await generationInput.repository.completePendingAssistant({
      assistantId: generationInput.pendingAssistant.id,
      text: "Here are your latest words.",
      provider: "openrouter",
      model: "test/model",
      usage: { inputTokens: 10, outputTokens: 4, totalTokens: 14 },
    });
  }
  assert.equal(fixture.sqlite.prepare(
    "SELECT COUNT(*) AS count FROM ai_chat_tool_calls",
  ).get().count, AI_CHAT_MAX_TOOL_CALLS_PER_TURN);
  return fixture;
}

function summaryWork(statements) {
  const sql = statements.join("\n");
  return {
    messages: (sql.match(/COUNT\s*\(\*\)\s+FROM\s+ai_chat_messages\b/giu) ?? []).length,
    targets: (sql.match(/COUNT\s*\(\*\)\s+FROM\s+ai_chat_practice_items\b/giu) ?? []).length,
    previews: (sql.match(/substr\s*\(\s*\w+\.content\b/giu) ?? []).length,
  };
}

test("ordinary generation skips full chat counts and previews, while summaries still include them", async (t) => {
  const fixture = await createFixture();
  const { database, sqlite, chatRepository } = fixture;
  t.after(() => sqlite.close());
  sqlite.exec(`
    WITH RECURSIVE seq(n) AS (SELECT 1 UNION ALL SELECT n + 1 FROM seq WHERE n < 2000)
    INSERT INTO ai_chat_messages (
      id, chat_id, role, sequence, content, status, practice_context_json,
      client_message_id, created_at, updated_at
    )
    SELECT 'message-' || n, 'chat-a', CASE WHEN n % 2 = 1 THEN 'user' ELSE 'assistant' END,
      n, 'Part ' || n, 'complete', '[]', 'old-' || ((n + 1) / 2),
      '2026-08-29T10:00:00.000Z', '2026-08-29T10:00:00.000Z'
    FROM seq
  `);
  const summary = await chatRepository.getChatSummary(USER.subject, "chat-a");
  assert.equal(summary.messageCount, 2000);
  assert.equal(summary.preview, "Part 2000");
  assert.deepEqual(summaryWork(database.statements), { messages: 1, targets: 1, previews: 1 });
  database.resetStatementCount();

  const generation = await prepareGeneration(fixture, []);
  assert.ok(generation.pendingAssistant.id);
  t.diagnostic(`Generation preparation used ${database.statementCount} SQL statements`);
  assert.ok(database.statementCount <= 23, "A first turn should not add SQL requests");
  assert.deepEqual(summaryWork(database.statements), { messages: 0, targets: 0, previews: 0 });
});

test("a full tool budget and an uncertain failure stay far below D1 Free's query limit", async () => {
  for (const terminal of ["complete", "failed"]) {
    const fixture = await runFullToolBudget({ terminal });
    // Shared tools may use more queries than this list, so keep a wide margin.
    assert.ok(fixture.database.statementCount <= D1_FREE_QUERIES_PER_INVOCATION / 10, String(fixture.database.statementCount));
    fixture.sqlite.close();
  }
});

test("turn cancellation is a separate five-statement repository invocation", async () => {
  const fixture = await createFixture();
  const started = await fixture.chatRepository.beginTurn("user-a", "chat-a", {
    clientMessageId: "budget-cancel",
    content: "Stop this response.",
    practiceContext: [],
  });
  assert.equal(started.assistant.status, "pending");
  fixture.database.resetStatementCount();

  const cancelled = await fixture.chatRepository.cancelTurn(
    "user-a",
    "chat-a",
    "budget-cancel",
  );

  assert.equal(cancelled.assistant.errorCode, "generation_cancelled");
  assert.equal(cancelled.attempt.errorCode, "generation_cancelled");
  assert.equal(fixture.database.statementCount, 5);
  assert.ok(fixture.database.statementCount <= D1_FREE_QUERIES_PER_INVOCATION);
  fixture.sqlite.close();
});

test("ambiguous max-target chat creation recovers within D1 Free's query limit", async () => {
  const fixture = await createFixture();
  const targets = [];
  for (let index = 0; index < 12; index += 1) {
    const phraseId = `create-phrase-${index}`;
    const meaningId = `create-meaning-${index}`;
    const timestamp = `2026-08-29T09:00:${String(index).padStart(2, "0")}.000Z`;
    fixture.sqlite.prepare(`
      INSERT INTO phrases (
        id, text, pattern, translation, context, source_type, owner_id, status,
        created_at, updated_at
      ) VALUES (?, ?, '', '', '', 'custom', 'user-a', 'pick', ?, ?)
    `).run(phraseId, `selected target ${index}`, timestamp, timestamp);
    fixture.sqlite.prepare(`
      INSERT INTO phrase_progress (user_id, phrase_id, status, created_at, updated_at)
      VALUES ('user-a', ?, 'to_learn', ?, ?)
    `).run(phraseId, timestamp, timestamp);
    fixture.sqlite.prepare(`
      INSERT INTO phrase_meanings (
        id, user_id, phrase_id, translation, normalized_translation, context,
        created_at, updated_at
      ) VALUES (?, 'user-a', ?, ?, ?, '', ?, ?)
    `).run(meaningId, phraseId, `meaning ${index}`, `meaning ${index}`, timestamp, timestamp);
    targets.push({
      source: "saved",
      phraseId,
      meaningMode: "selected",
      selectedMeaningId: meaningId,
    });
  }
  fixture.database.resetStatementCount();

  const resolved = await resolveAppSession(new Request("https://unmumble.online/", {
    headers: { Cookie: `${APP_SESSION_COOKIE}=${SESSION_TOKEN}` },
  }), d1AppSessionStore(fixture.database), {
    now: new Date("2026-08-29T10:00:00.000Z"),
  });
  assert.deepEqual(resolved, USER);
  await ensureUserOnColdPath(fixture.database);
  fixture.database.throwAfterNextBatchCommit = true;

  const chat = await createChatWithVocabularyOpening({
    chatRepository: fixture.chatRepository,
    vocabularyRepository: fixture.vocabularyRepository,
    userId: USER.subject,
    targets,
  });

  assert.equal(chat.targets.length, 12);
  assert.equal(chat.messages.length, 1);
  assert.equal(fixture.database.statementCount, 49);
  assert.ok(fixture.database.statementCount <= D1_FREE_QUERIES_PER_INVOCATION);
  assert.equal(fixture.sqlite.prepare(
    "SELECT COUNT(*) AS count FROM ai_chats WHERE user_id = 'user-a'",
  ).get().count, 2);
  fixture.sqlite.close();
});
