import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import { canonicalTraceJson, sha256Hex } from "../lib/ai-chat/tool-trace.ts";
import { createAiCardPlanner } from "../lib/ai-chat/card-proposals.ts";
import { editPracticePhrase, readPracticePhrase } from "../lib/vocabulary/edit-practice-phrase.ts";
import { readPracticeCards, savePracticeCards } from "../lib/vocabulary/practice-cards.ts";
import { createVocabularyMutationPlanner } from "../lib/vocabulary/mutations.ts";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const proposalModule = await import("../lib/ai-chat/write-proposals.ts").catch(() => ({}));

class SQLiteD1Statement {
  constructor(database, sql, bindings = []) {
    this.database = database;
    this.sql = sql;
    this.bindings = bindings;
  }

  bind(...bindings) {
    return new SQLiteD1Statement(this.database, this.sql, bindings);
  }

  execute() {
    const statement = this.database.prepare(this.sql);
    if (statement.columns().length > 0) {
      return { results: statement.all(...this.bindings), success: true, meta: {} };
    }
    const result = statement.run(...this.bindings);
    return { results: [], success: true, meta: { changes: Number(result.changes) } };
  }

  async first() {
    return this.database.prepare(this.sql).get(...this.bindings) || null;
  }

  async all() {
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

class SQLiteD1Database {
  constructor(database) {
    this.database = database;
    this.throwBeforeNextBatch = false;
    this.throwAfterNextBatchCommit = false;
  }

  prepare(sql) {
    return new SQLiteD1Statement(this.database, sql);
  }

  async batch(statements) {
    if (this.throwBeforeNextBatch) {
      this.throwBeforeNextBatch = false;
      throw new Error("simulated pre-execution failure");
    }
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
      throw new Error("simulated ambiguous post-commit failure");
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

function createFixture(makePlanner = createVocabularyMutationPlanner) {
  assert.equal(
    typeof proposalModule.createAiChatWriteProposalRepository,
    "function",
    "createAiChatWriteProposalRepository must be exported",
  );
  const sqlite = new DatabaseSync(":memory:");
  sqlite.exec("PRAGMA foreign_keys = ON");
  applyMigrations(sqlite);
  sqlite.exec(`
    INSERT INTO users (id, email, display_name, created_at, updated_at) VALUES
      ('user-a', '', '', '2026-08-30T10:00:00Z', '2026-08-30T10:00:00Z'),
      ('user-b', '', '', '2026-08-30T10:00:00Z', '2026-08-30T10:00:00Z');
    INSERT INTO ai_chats (id, user_id, title, explanation_language, created_at, updated_at)
    VALUES ('chat-a', 'user-a', '', 'ru', '2026-08-30T10:00:00Z', '2026-08-30T10:00:00Z');
    INSERT INTO ai_chat_messages (
      id, chat_id, role, sequence, content, status, practice_context_json,
      client_message_id, created_at, updated_at
    ) VALUES
      ('user-message', 'chat-a', 'user', 1, 'add them', 'complete', '[]', 'client-a',
       '2026-08-30T10:00:00Z', '2026-08-30T10:00:00Z'),
      ('assistant-message', 'chat-a', 'assistant', 2, 'I prepared this change.', 'complete', '[]', 'client-a',
       '2026-08-30T10:00:00Z', '2026-08-30T10:00:00Z');
    INSERT INTO ai_chat_assistant_attempts (
      id, user_id, chat_id, user_message_id, assistant_message_id, attempt_number,
      status, lease_expires_at, created_at, updated_at, completed_at
    ) VALUES (
      'attempt-1', 'user-a', 'chat-a', 'user-message', 'assistant-message', 1,
      'complete', '2026-08-30T10:01:00Z', '2026-08-30T10:00:00Z',
      '2026-08-30T10:00:01Z', '2026-08-30T10:00:01Z'
    );
    INSERT INTO ai_chat_tool_calls (
      id, user_id, chat_id, user_message_id, assistant_attempt_id,
      provider_tool_call_id, tool_name, args_json, args_sha256, status,
      result_json, created_at, completed_at
    ) VALUES (
      'tool-call-1', 'user-a', 'chat-a', 'user-message', 'attempt-1',
      'provider-call-1', 'propose_vocabulary_entries', '{}', '${"a".repeat(64)}',
      'succeeded', '{"ok":true}', '2026-08-30T10:00:00Z', '2026-08-30T10:00:01Z'
    );
  `);
  const database = new SQLiteD1Database(sqlite);
  let id = 0;
  const options = {
    createId: (kind) => `${kind}-${++id}`,
    now: () => `2026-08-30T10:00:${String(10 + id).padStart(2, "0")}Z`,
  };
  const planner = makePlanner(database, options);
  const repository = proposalModule.createAiChatWriteProposalRepository(
    database,
    planner,
    options,
  );
  return { database, planner, repository, sqlite };
}

async function insertProposal(fixture, {
  id = "proposal-1",
  operation = "vocabulary.add-entries/v1",
  targetKey = "entries",
  args = { entries: [{ text: "uncanny", translation: "странный" }] },
  result = {
    ok: true,
    saved: true,
    entries: [{ text: "uncanny", state: "added" }],
  },
  publicPayload = {
    operation: "add_vocabulary_entries",
    items: [{ id: "entry-1", text: "uncanny", translation: "странный" }],
  },
} = {}) {
  const mutationInputJson = canonicalTraceJson({ args, result });
  const mutationInputSha256 = await sha256Hex(mutationInputJson);
  fixture.sqlite.prepare(`
    INSERT INTO ai_chat_vocabulary_write_proposals (
      id, user_id, chat_id, user_message_id, assistant_message_id,
      origin_attempt_id, origin_tool_call_id, operation, target_key,
      mutation_input_json, mutation_input_sha256, public_json, status,
      created_at, updated_at
    ) VALUES (
      ?, 'user-a', 'chat-a', 'user-message', 'assistant-message',
      'attempt-1', 'tool-call-1', ?, ?, ?, ?, ?, 'pending',
      '2026-08-30T10:00:01Z', '2026-08-30T10:00:01Z'
    )
  `).run(
    id,
    operation,
    targetKey,
    mutationInputJson,
    mutationInputSha256,
    canonicalTraceJson(publicPayload),
  );
}

test("confirm atomically commits a bulk proposal and replays the canonical result", async () => {
  const fixture = createFixture();
  await insertProposal(fixture, {
    args: { entries: [
      { text: "uncanny", translation: "странный" },
      { text: "break even", translation: "окупаться" },
    ] },
    result: {
      ok: true,
      saved: true,
      entries: [
        { text: "uncanny", state: "added" },
        { text: "break even", state: "added" },
      ],
    },
    publicPayload: {
      operation: "add_vocabulary_entries",
      items: [
        { id: "entry-1", text: "uncanny", translation: "странный" },
        { id: "entry-2", text: "break even", translation: "окупаться" },
      ],
    },
  });

  const first = await fixture.repository.decide(
    "user-a",
    "chat-a",
    "proposal-1",
    "confirm",
  );
  const replay = await fixture.repository.decide(
    "user-a",
    "chat-a",
    "proposal-1",
    "confirm",
  );

  assert.equal(first.status, "confirmed");
  assert.deepEqual(first.result.entries, [
    { state: "added", text: "uncanny" },
    { state: "added", text: "break even" },
  ]);
  assert.deepEqual(replay, first);
  assert.equal(fixture.sqlite.prepare(`
    SELECT count(*) AS count FROM phrases
    WHERE owner_id = 'user-a' AND text IN ('uncanny', 'break even')
  `).get().count, 2);
  assert.equal(fixture.sqlite.prepare(
    "SELECT count(*) AS count FROM ai_chat_tool_mutation_receipts",
  ).get().count, 1);
  assert.deepEqual({ ...fixture.sqlite.prepare(`
    SELECT status, error_code, decided_at IS NOT NULL AS decided
    FROM ai_chat_vocabulary_write_proposals WHERE id = 'proposal-1'
  `).get() }, { status: "committed", error_code: null, decided: 1 });
});

test("cancel is durable, idempotent, and never executes the proposal", async () => {
  const fixture = createFixture();
  await insertProposal(fixture);

  const cancelled = await fixture.repository.decide(
    "user-a",
    "chat-a",
    "proposal-1",
    "cancel",
  );
  const replay = await fixture.repository.decide(
    "user-a",
    "chat-a",
    "proposal-1",
    "cancel",
  );

  assert.equal(cancelled.status, "cancelled");
  assert.deepEqual(replay, cancelled);
  assert.equal(fixture.sqlite.prepare(
    "SELECT count(*) AS count FROM phrases WHERE text = 'uncanny' COLLATE NOCASE",
  ).get().count, 0);
  await assert.rejects(
    fixture.repository.decide("user-a", "chat-a", "proposal-1", "confirm"),
    (error) => error?.code === "conflict",
  );
});

test("stale compare-and-swap becomes a terminal conflict without overwriting progress", async () => {
  const fixture = createFixture();
  fixture.sqlite.exec(`
    INSERT INTO phrases (
      id, text, pattern, source_type, owner_id, status, created_at, updated_at
    ) VALUES ('phrase-run', 'run', '', 'preset', NULL, 'pick', 'now', 'now');
    INSERT INTO phrase_progress (user_id, phrase_id, status, created_at, updated_at)
    VALUES ('user-a', 'phrase-run', 'learning_now', 'now', 'now');
  `);
  await insertProposal(fixture, {
    operation: "vocabulary.set-category/v1",
    targetKey: "phrase-run",
    args: {
      phraseId: "phrase-run",
      expectedStoredStatus: "learning_now",
      category: "learned",
    },
    result: { ok: true, updated: true, phraseId: "phrase-run", category: "learned" },
    publicPayload: {
      operation: "set_vocabulary_category",
      items: [{ id: "entry-1", text: "run", fromCategory: "learning", toCategory: "learned" }],
    },
  });
  fixture.sqlite.prepare(`
    UPDATE phrase_progress SET status = 'to_learn'
    WHERE user_id = 'user-a' AND phrase_id = 'phrase-run'
  `).run();

  const result = await fixture.repository.decide(
    "user-a",
    "chat-a",
    "proposal-1",
    "confirm",
  );
  assert.equal(result.status, "failed");
  assert.equal(result.errorCode, "mutation_conflict");
  assert.equal(fixture.sqlite.prepare(`
    SELECT status FROM phrase_progress
    WHERE user_id = 'user-a' AND phrase_id = 'phrase-run'
  `).get().status, "to_learn");
  assert.equal(fixture.sqlite.prepare(
    "SELECT count(*) AS count FROM ai_chat_tool_mutation_receipts",
  ).get().count, 0);
});

test("already-pending legacy category proposals remain confirmable", async () => {
  const fixture = createFixture();
  fixture.sqlite.exec(`
    INSERT INTO phrases (
      id, text, pattern, source_type, owner_id, status, created_at, updated_at
    ) VALUES ('phrase-run', 'run', '', 'preset', NULL, 'pick', 'now', 'now');
    INSERT INTO phrase_progress (user_id, phrase_id, status, created_at, updated_at)
    VALUES ('user-a', 'phrase-run', 'learning_now', 'now', 'now');
  `);
  await insertProposal(fixture, {
    operation: "vocabulary.set-category/v1",
    targetKey: "phrase-run",
    args: {
      phraseId: "phrase-run",
      expectedStoredStatus: "learning_now",
      category: "learned",
    },
    result: { ok: true, updated: true, phraseId: "phrase-run", category: "learned" },
    publicPayload: {
      operation: "set_vocabulary_category",
      items: [{ id: "entry-1", text: "run", fromCategory: "learning", toCategory: "learned" }],
    },
  });

  const result = await fixture.repository.decide(
    "user-a", "chat-a", "proposal-1", "confirm",
  );
  assert.equal(result.status, "confirmed");
  assert.equal(fixture.sqlite.prepare(`
    SELECT status FROM phrase_progress
    WHERE user_id = 'user-a' AND phrase_id = 'phrase-run'
  `).get().status, "learnt");
  fixture.sqlite.close();
});

test("confirmed mixed removal is owner-safe, atomic, and replayable", async () => {
  const fixture = createFixture();
  fixture.sqlite.exec(`
    INSERT INTO phrases (
      id, text, pattern, source_type, owner_id, status, created_at, updated_at
    ) VALUES
      ('phrase-shared', 'shared word', '', 'preset', NULL, 'pick', 'now', 'now'),
      ('phrase-owned', 'owned word', '', 'custom', 'user-a', 'pick', 'now', 'now');
    INSERT INTO phrase_progress (user_id, phrase_id, status, created_at, updated_at) VALUES
      ('user-a', 'phrase-shared', 'learning_now', 'now', 'now'),
      ('user-b', 'phrase-shared', 'learnt', 'now', 'now'),
      ('user-a', 'phrase-owned', 'to_learn', 'now', 'now');
  `);
  await insertProposal(fixture, {
    operation: "vocabulary.change-state/v1",
    targetKey: "entries",
    args: {
      destination: "removed",
      entries: [
        {
          phraseId: "phrase-shared",
          text: "shared word",
          sourceType: "preset",
          expectedStoredStatus: "learning_now",
        },
        {
          phraseId: "phrase-owned",
          text: "owned word",
          sourceType: "custom",
          expectedStoredStatus: "to_learn",
        },
      ],
    },
    result: {
      ok: true,
      updated: true,
      entries: [
        { phraseId: "phrase-shared", text: "shared word", state: "removed" },
        { phraseId: "phrase-owned", text: "owned word", state: "removed" },
      ],
    },
    publicPayload: {
      operation: "change_vocabulary_state",
      items: [
        {
          id: "phrase-shared",
          text: "shared word",
          fromCategory: "learning",
          toCategory: "removed",
        },
        {
          id: "phrase-owned",
          text: "owned word",
          fromCategory: "to_learn",
          toCategory: "removed",
        },
      ],
    },
  });

  const first = await fixture.repository.decide(
    "user-a", "chat-a", "proposal-1", "confirm",
  );
  const replay = await fixture.repository.decide(
    "user-a", "chat-a", "proposal-1", "confirm",
  );

  assert.equal(first.status, "confirmed");
  assert.deepEqual(replay, first);
  assert.equal(fixture.sqlite.prepare(`
    SELECT status FROM phrase_progress
    WHERE user_id = 'user-a' AND phrase_id = 'phrase-shared'
  `).get().status, "pick");
  assert.equal(fixture.sqlite.prepare(`
    SELECT status FROM phrase_progress
    WHERE user_id = 'user-b' AND phrase_id = 'phrase-shared'
  `).get().status, "learnt");
  assert.equal(fixture.sqlite.prepare(
    "SELECT count(*) AS count FROM phrases WHERE id = 'phrase-shared'",
  ).get().count, 1);
  assert.equal(fixture.sqlite.prepare(
    "SELECT count(*) AS count FROM phrases WHERE id = 'phrase-owned'",
  ).get().count, 0);
  assert.equal(fixture.sqlite.prepare(
    "SELECT count(*) AS count FROM ai_chat_tool_mutation_receipts",
  ).get().count, 1);
  fixture.sqlite.close();
});

test("stale removal becomes a terminal conflict with no partial removal", async () => {
  const fixture = createFixture();
  fixture.sqlite.exec(`
    INSERT INTO phrases (
      id, text, pattern, source_type, owner_id, status, created_at, updated_at
    ) VALUES
      ('phrase-shared', 'shared word', '', 'preset', NULL, 'pick', 'now', 'now'),
      ('phrase-owned', 'owned word', '', 'custom', 'user-a', 'pick', 'now', 'now');
    INSERT INTO phrase_progress (user_id, phrase_id, status, created_at, updated_at) VALUES
      ('user-a', 'phrase-shared', 'learning_now', 'now', 'now'),
      ('user-a', 'phrase-owned', 'to_learn', 'now', 'now');
  `);
  const args = {
    destination: "removed",
    entries: [
      {
        phraseId: "phrase-shared",
        text: "shared word",
        sourceType: "preset",
        expectedStoredStatus: "learning_now",
      },
      {
        phraseId: "phrase-owned",
        text: "owned word",
        sourceType: "custom",
        expectedStoredStatus: "to_learn",
      },
    ],
  };
  await insertProposal(fixture, {
    operation: "vocabulary.change-state/v1",
    targetKey: "entries",
    args,
    result: {
      ok: true,
      updated: true,
      entries: args.entries.map(({ phraseId, text }) => ({
        phraseId,
        text,
        state: "removed",
      })),
    },
    publicPayload: {
      operation: "change_vocabulary_state",
      items: args.entries.map(({ phraseId, text }) => ({
        id: phraseId,
        text,
        fromCategory: "to_learn",
        toCategory: "removed",
      })),
    },
  });
  fixture.sqlite.exec("DELETE FROM phrases WHERE id = 'phrase-owned'");

  const result = await fixture.repository.decide(
    "user-a", "chat-a", "proposal-1", "confirm",
  );
  assert.equal(result.status, "failed");
  assert.equal(result.errorCode, "mutation_conflict");
  assert.equal(fixture.sqlite.prepare(`
    SELECT status FROM phrase_progress
    WHERE user_id = 'user-a' AND phrase_id = 'phrase-shared'
  `).get().status, "learning_now");
  assert.equal(fixture.sqlite.prepare(
    "SELECT count(*) AS count FROM ai_chat_tool_mutation_receipts",
  ).get().count, 0);
  fixture.sqlite.close();
});

test("cancelled removal never changes vocabulary", async () => {
  const fixture = createFixture();
  fixture.sqlite.exec(`
    INSERT INTO phrases (
      id, text, pattern, source_type, owner_id, status, created_at, updated_at
    ) VALUES ('phrase-owned', 'owned word', '', 'custom', 'user-a', 'pick', 'now', 'now');
    INSERT INTO phrase_progress (user_id, phrase_id, status, created_at, updated_at)
    VALUES ('user-a', 'phrase-owned', 'to_learn', 'now', 'now');
  `);
  await insertProposal(fixture, {
    operation: "vocabulary.change-state/v1",
    targetKey: "entries",
    args: {
      destination: "removed",
      entries: [{
        phraseId: "phrase-owned",
        text: "owned word",
        sourceType: "custom",
        expectedStoredStatus: "to_learn",
      }],
    },
    result: {
      ok: true,
      updated: true,
      entries: [{ phraseId: "phrase-owned", text: "owned word", state: "removed" }],
    },
    publicPayload: {
      operation: "change_vocabulary_state",
      items: [{
        id: "phrase-owned",
        text: "owned word",
        fromCategory: "to_learn",
        toCategory: "removed",
      }],
    },
  });

  const result = await fixture.repository.decide(
    "user-a", "chat-a", "proposal-1", "cancel",
  );
  assert.equal(result.status, "cancelled");
  assert.equal(fixture.sqlite.prepare(
    "SELECT count(*) AS count FROM phrases WHERE id = 'phrase-owned'",
  ).get().count, 1);
  assert.equal(fixture.sqlite.prepare(`
    SELECT status FROM phrase_progress
    WHERE user_id = 'user-a' AND phrase_id = 'phrase-owned'
  `).get().status, "to_learn");
  fixture.sqlite.close();
});

test("owner scope and ambiguous D1 outcomes fail or recover safely", async () => {
  const foreign = createFixture();
  await insertProposal(foreign);
  await assert.rejects(
    foreign.repository.decide("user-b", "chat-a", "proposal-1", "confirm"),
    (error) => error?.code === "not_found",
  );

  const ambiguous = createFixture();
  await insertProposal(ambiguous);
  ambiguous.database.throwAfterNextBatchCommit = true;
  const recovered = await ambiguous.repository.decide(
    "user-a",
    "chat-a",
    "proposal-1",
    "confirm",
  );
  assert.equal(recovered.status, "confirmed");

  const transient = createFixture();
  await insertProposal(transient);
  transient.database.throwBeforeNextBatch = true;
  await assert.rejects(
    transient.repository.decide("user-a", "chat-a", "proposal-1", "confirm"),
    (error) => error?.code === "operation_failed",
  );
  assert.equal(transient.sqlite.prepare(`
    SELECT status FROM ai_chat_vocabulary_write_proposals WHERE id = 'proposal-1'
  `).get().status, "pending");
});

test("public listing exposes only complete-assistant display state", async () => {
  const fixture = createFixture();
  await insertProposal(fixture);
  const proposals = await fixture.repository.listForChat("user-a", "chat-a");
  assert.equal(proposals.length, 1);
  assert.deepEqual(proposals[0], {
    id: "proposal-1",
    assistantMessageId: "assistant-message",
    operation: "add_vocabulary_entries",
    items: [{ id: "entry-1", text: "uncanny", translation: "странный" }],
    status: "pending",
    result: null,
    errorCode: null,
    createdAt: "2026-08-30T10:00:01Z",
    decidedAt: null,
  });
  assert.equal("targetKey" in proposals[0], false);
  assert.equal("mutationInput" in proposals[0], false);
  fixture.sqlite.prepare(`
    UPDATE ai_chat_messages SET status = 'pending' WHERE id = 'assistant-message'
  `).run();
  assert.deepEqual(await fixture.repository.listForChat("user-a", "chat-a"), []);
});

test("proposals from a failed origin attempt stay hidden and unconfirmable", async () => {
  const fixture = createFixture();
  await insertProposal(fixture);
  fixture.sqlite.prepare(`
    UPDATE ai_chat_assistant_attempts
    SET status = 'failed', error_code = 'response_incomplete',
        completed_at = '2026-08-30T10:00:02Z'
    WHERE id = 'attempt-1'
  `).run();

  assert.deepEqual(await fixture.repository.listForChat("user-a", "chat-a"), []);
  await assert.rejects(
    fixture.repository.decide("user-a", "chat-a", "proposal-1", "confirm"),
    (error) => error?.code === "not_found",
  );
  assert.equal(fixture.sqlite.prepare(`
    SELECT status FROM ai_chat_vocabulary_write_proposals WHERE id = 'proposal-1'
  `).get().status, "pending");
});

test("one mixed change-set proposal is listed, confirmed atomically, and replayed", async () => {
  const fixture = createFixture();
  fixture.sqlite.exec(`
    INSERT INTO phrases (
      id, text, pattern, source_type, owner_id, status, created_at, updated_at
    ) VALUES ('phrase-existing', 'existing', 'existing', 'custom', 'user-a', 'pick',
      '2026-08-30T09:00:00Z', '2026-08-30T09:00:00Z');
    INSERT INTO phrase_progress (user_id, phrase_id, status, created_at, updated_at)
    VALUES ('user-a', 'phrase-existing', 'to_learn',
      '2026-08-30T09:00:00Z', '2026-08-30T09:00:00Z');
  `);
  const plan = await fixture.planner.planChangeSet("user-a", {
    changes: [
      { action: "add_entry", text: "new word", translation: "новое слово" },
      { action: "change_state", text: "existing", destination: "learned" },
    ],
  });
  await insertProposal(fixture, {
    operation: plan.operation,
    targetKey: plan.targetKey,
    args: plan.canonicalArgs,
    result: plan.canonicalResult,
    publicPayload: {
      operation: "vocabulary_change_set",
      items: plan.publicItems,
    },
  });

  const listed = await fixture.repository.listForChat("user-a", "chat-a");
  assert.equal(listed.length, 1);
  assert.equal(listed[0].operation, "vocabulary_change_set");
  assert.deepEqual(
    listed[0].items.map((item) => item.actionType),
    ["add_entry", "change_state"],
  );

  const confirmed = await fixture.repository.decide(
    "user-a", "chat-a", "proposal-1", "confirm",
  );
  const replay = await fixture.repository.decide(
    "user-a", "chat-a", "proposal-1", "confirm",
  );
  assert.equal(confirmed.status, "confirmed");
  assert.deepEqual(replay, confirmed);
  assert.equal(fixture.sqlite.prepare(`
    SELECT count(*) AS count
    FROM phrases JOIN phrase_progress AS progress ON progress.phrase_id = phrases.id
    WHERE phrases.text = 'new word' AND progress.user_id = 'user-a'
      AND progress.status = 'to_learn'
  `).get().count, 1);
  assert.equal(fixture.sqlite.prepare(`
    SELECT status FROM phrase_progress
    WHERE user_id = 'user-a' AND phrase_id = 'phrase-existing'
  `).get().status, "learnt");
  fixture.sqlite.close();
});

async function proposeCards(fixture, ...changes) {
  const plan = await fixture.planner.planChangeSet("user-a", { changes });
  await insertProposal(fixture, {
    operation: plan.operation,
    targetKey: plan.targetKey,
    args: plan.canonicalArgs,
    result: plan.canonicalResult,
    publicPayload: { operation: "vocabulary_change_set", items: plan.publicItems },
  });
  return plan;
}

const confirmCards = fixture => fixture.repository.decide("user-a", "chat-a", "proposal-1", "confirm");
const savedRun = { text: "run", translation: "управлять, руководить", context: "I run the shop." };

test("AI confirmation saves a second sense separately, alongside bulk inserts, and replays once", async () => {
  const fixture = createFixture(createAiCardPlanner);
  await savePracticeCards(fixture.database, "user-a", [savedRun]);
  await proposeCards(fixture,
    { action: "add_meaning", text: "run", translation: "бежать", context: "We run." },
    { action: "add_entry", text: "new word", translation: "слово" },
  );
  const first = await confirmCards(fixture);
  assert.equal(first.status, "confirmed");
  assert.deepEqual(await confirmCards(fixture), first);
  const rows = await readPracticeCards(fixture.database, "user-a", ["run"]);
  assert.deepEqual(rows.map(row => row.context).sort(), ["I run the shop.", "We run."]);
  assert.deepEqual(fixture.sqlite.prepare(`
    SELECT card_key, count(m.id) AS meanings FROM phrases p
    JOIN phrase_meanings m ON m.phrase_id = p.id WHERE p.owner_id = 'user-a'
    GROUP BY p.id ORDER BY card_key
  `).all().map(row => [row.card_key, row.meanings]), [
    ["t:бежать", 1], ["t:руководить,управлять", 1], ["t:слово", 1],
  ]);
  fixture.sqlite.close();
});

test("AI repeats match a comma alternative without changing the existing example", async () => {
  const fixture = createFixture(createAiCardPlanner);
  await savePracticeCards(fixture.database, "user-a", [savedRun]);
  const plan = await proposeCards(fixture,
    { action: "add_entry", text: "RUN", translation: "управлять", context: "Other example" },
  );
  assert.equal(plan.publicItems[0].context, savedRun.context);
  assert.equal((await confirmCards(fixture)).status, "confirmed");
  const rows = await readPracticeCards(fixture.database, "user-a", ["run"]);
  assert.deepEqual(rows.map(row => [row.translation, row.context]), [[savedRun.translation, savedRun.context]]);
  fixture.sqlite.close();
});

test("AI explicit edits update the custom card key and release the old translation", async () => {
  const fixture = createFixture(createAiCardPlanner);
  await savePracticeCards(fixture.database, "user-a", [savedRun]);
  await proposeCards(fixture, { action: "update_meaning", text: "run", translation: "бежать" });
  assert.equal((await confirmCards(fixture)).status, "confirmed");
  assert.equal(fixture.sqlite.prepare("SELECT card_key FROM phrases WHERE owner_id='user-a'").get().card_key,
    "t:бежать");
  assert.equal((await savePracticeCards(fixture.database, "user-a", [savedRun]))[0].created, true);
  await assert.rejects(() => fixture.planner.planChangeSet("user-a", {
    changes: [{ action: "update_meaning", text: "run", translation: "неясно" }],
  }), { reason: "conflicting_changes" });
  fixture.sqlite.close();
});

test("stale AI additions cannot commit other changes in a mixed proposal", async () => {
  const fixture = createFixture(createAiCardPlanner);
  await savePracticeCards(fixture.database, "user-a", [savedRun]);
  await proposeCards(fixture,
    { action: "add_meaning", text: "run", translation: "бежать" },
    { action: "add_entry", text: "new word", translation: "слово" },
  );
  const batch = fixture.database.batch.bind(fixture.database);
  fixture.database.batch = statements => {
    fixture.sqlite.exec("UPDATE phrase_progress SET status = 'pick' WHERE user_id = 'user-a'");
    return batch(statements);
  };
  const failed = await confirmCards(fixture);
  assert.equal(failed.status, "failed");
  assert.equal(failed.errorCode, "mutation_conflict");
  assert.equal(fixture.sqlite.prepare("SELECT count(*) n FROM phrases WHERE owner_id='user-a'").get().n, 1);
  assert.equal(fixture.sqlite.prepare("SELECT count(*) n FROM ai_chat_tool_mutation_receipts").get().n, 0);
  fixture.sqlite.close();
});

test("old pending AI writes cannot bypass practice card checks", async () => {
  const fixture = createFixture(createAiCardPlanner);
  await insertProposal(fixture);
  const failed = await confirmCards(fixture);
  assert.equal(failed.status, "failed");
  assert.equal(failed.errorCode, "mutation_conflict");
  assert.equal(fixture.sqlite.prepare("SELECT count(*) n FROM phrases WHERE owner_id='user-a'").get().n, 0);
  fixture.sqlite.close();
});

test("AI cannot attach a proposed meaning after its source word was renamed", async () => {
  const fixture = createFixture(createAiCardPlanner);
  await savePracticeCards(fixture.database, "user-a", [savedRun]);
  await proposeCards(fixture, { action: "add_meaning", text: "run", translation: "бежать" });
  fixture.sqlite.exec("UPDATE phrases SET text = 'walk' WHERE owner_id = 'user-a'");
  assert.equal((await confirmCards(fixture)).errorCode, "mutation_conflict");
  assert.equal(fixture.sqlite.prepare("SELECT count(*) n FROM phrases WHERE owner_id='user-a'").get().n, 1);
  fixture.sqlite.close();
});

for (const action of ["add_entry", "add_meaning"]) {
  test(`AI ${action} cannot save an unseen example after a matched card changes`, async () => {
    const fixture = createFixture(createAiCardPlanner);
    const [saved] = await savePracticeCards(fixture.database, "user-a", [savedRun]);
    const plan = await proposeCards(fixture,
      { action, text: "run", translation: "управлять", context: "New unapproved context." },
      { action: "add_entry", text: "unrelated", translation: "другой" },
    );
    assert.equal(plan.publicItems[0].context, savedRun.context);
    const before = await readPracticePhrase(fixture.database, "user-a", saved.phraseId);
    assert.equal(await editPracticePhrase(fixture.database, "user-a", before,
      { text: "run", translation: "бегать" }), saved.phraseId);
    assert.equal((await confirmCards(fixture)).errorCode, "mutation_conflict");
    const rows = await readPracticeCards(fixture.database, "user-a", ["run", "unrelated"]);
    assert.deepEqual(rows.map(row => [row.translation, row.context]), [["бегать", savedRun.context]]);
    assert.equal(fixture.sqlite.prepare("SELECT count(*) n FROM ai_chat_tool_mutation_receipts").get().n, 0);
    fixture.sqlite.close();
  });

  test(`AI ${action} does not carry an old example into a new card when no example was requested`, async () => {
    const fixture = createFixture(createAiCardPlanner);
    await savePracticeCards(fixture.database, "user-a", [{ text: "run", context: savedRun.context }]);
    await savePracticeCards(fixture.database, "user-a", [{ text: "run", translation: "управлять" }]);
    const plan = await proposeCards(fixture, { action, text: "run", translation: "бегать" });
    assert.equal(plan.publicItems[0].context ?? "", "");
    assert.equal((await confirmCards(fixture)).status, "confirmed");
    const rows = await readPracticeCards(fixture.database, "user-a", ["run"]);
    assert.deepEqual(rows.map(row => [row.translation, row.context]).sort(),
      [["бегать", ""], ["управлять", savedRun.context]]);
    fixture.sqlite.close();
  });
}

test("AI confirmation cannot switch from an existing card to a new one with the same example", async () => {
  const fixture = createFixture(createAiCardPlanner);
  const [saved] = await savePracticeCards(fixture.database, "user-a", [savedRun]);
  await proposeCards(fixture,
    { action: "add_entry", text: "run", translation: "управлять", context: savedRun.context },
  );
  const before = await readPracticePhrase(fixture.database, "user-a", saved.phraseId);
  await editPracticePhrase(fixture.database, "user-a", before, { text: "run", translation: "бегать" });
  assert.equal((await confirmCards(fixture)).errorCode, "mutation_conflict");
  assert.equal((await readPracticeCards(fixture.database, "user-a", ["run"])).length, 1);
  fixture.sqlite.close();
});
