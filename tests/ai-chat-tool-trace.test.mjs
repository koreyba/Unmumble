import assert from "node:assert/strict";
import test from "node:test";
import {
  createTraceFixture,
  insertAttempt,
  insertReceipt,
  insertToolCall,
} from "./helpers/tool-trace.mjs";

test("assistant retries create distinct immutable attempt identities with only one pending lease", (t) => {
  const database = createTraceFixture(t);
  insertAttempt(database);

  assert.throws(
    () => insertAttempt(database, { id: "attempt-2", attemptNumber: 2 }),
    /UNIQUE constraint failed/u,
  );
  database.exec(`
    UPDATE ai_chat_assistant_attempts
    SET status = 'expired', updated_at = '2026-08-29T10:01:01Z', completed_at = '2026-08-29T10:01:01Z'
    WHERE id = 'attempt-1';
  `);
  insertAttempt(database, { id: "attempt-2", attemptNumber: 2 });
  assert.deepEqual(
    database.prepare(`
      SELECT id, attempt_number AS attemptNumber
      FROM ai_chat_assistant_attempts
      ORDER BY attempt_number
    `).all().map((row) => ({ ...row })),
    [
      { id: "attempt-1", attemptNumber: 1 },
      { id: "attempt-2", attemptNumber: 2 },
    ],
  );
  assert.throws(
    () => insertAttempt(database, { id: "attempt-duplicate-number", attemptNumber: 2, status: "failed" }),
    /UNIQUE constraint failed/u,
  );
  assert.throws(
    () => insertAttempt(database, { id: "attempt-invalid", attemptNumber: 3, status: "unknown" }),
    /CHECK constraint failed/u,
  );
  assert.throws(
    () => insertAttempt(database, { id: "attempt-json", attemptNumber: 3, status: "failed", usageJson: "not-json" }),
    /CHECK constraint failed/u,
  );
  assert.throws(
    () => insertAttempt(database, {
      id: "attempt-large-json",
      attemptNumber: 3,
      status: "failed",
      usageJson: JSON.stringify({ detail: "x".repeat(4_100) }),
    }),
    /CHECK constraint failed/u,
  );
});

test("tool calls and mutation receipts reject duplicate logical executions and malformed payloads", (t) => {
  const database = createTraceFixture(t);
  insertAttempt(database);
  insertReceipt(database);
  insertToolCall(database);

  assert.throws(
    () => insertReceipt(database, { id: "receipt-duplicate", targetKey: "run" }),
    /UNIQUE constraint failed/u,
  );
  assert.throws(
    () => insertToolCall(database, { id: "tool-call-duplicate" }),
    /UNIQUE constraint failed/u,
  );
  assert.throws(
    () => insertToolCall(database, {
      id: "tool-call-invalid-json",
      providerToolCallId: "provider-call-invalid-json",
      receiptId: null,
      argsJson: "not-json",
      status: "received",
      resultJson: null,
    }),
    /CHECK constraint failed/u,
  );
  assert.throws(
    () => insertToolCall(database, {
      id: "tool-call-large-json",
      providerToolCallId: "provider-call-large-json",
      receiptId: null,
      argsJson: JSON.stringify({ text: "x".repeat(4_100) }),
      status: "received",
      resultJson: null,
    }),
    /CHECK constraint failed/u,
  );
  assert.throws(
    () => insertReceipt(database, {
      id: "receipt-bad-hash",
      targetKey: "different",
      argsSha256: "not-a-sha256",
    }),
    /CHECK constraint failed/u,
  );
  assert.throws(
    () => insertReceipt(database, {
      id: "receipt-invalid-result",
      targetKey: "invalid-result",
      resultJson: "not-json",
    }),
    /CHECK constraint failed/u,
  );
  assert.throws(
    () => insertToolCall(database, {
      id: "tool-call-large-result",
      providerToolCallId: "provider-call-large-result",
      receiptId: null,
      status: "failed",
      resultJson: JSON.stringify({ detail: "x".repeat(8_200) }),
    }),
    /CHECK constraint failed/u,
  );
});

test("a committed mutation receipt survives an assistant retry and can be replayed", (t) => {
  const database = createTraceFixture(t);
  insertAttempt(database);
  insertReceipt(database);
  insertToolCall(database);

  database.exec(`
    UPDATE ai_chat_assistant_attempts
    SET status = 'expired', updated_at = '2026-08-29T10:01:01Z', completed_at = '2026-08-29T10:01:01Z'
    WHERE id = 'attempt-1';
  `);
  insertAttempt(database, { id: "attempt-2", attemptNumber: 2 });

  assert.throws(
    () => insertReceipt(database, {
      id: "receipt-retry",
      attemptId: "attempt-2",
    }),
    /UNIQUE constraint failed/u,
  );
  insertToolCall(database, {
    id: "tool-call-replayed",
    attemptId: "attempt-2",
    status: "replayed",
  });

  assert.equal(
    database.prepare("SELECT count(*) AS count FROM ai_chat_tool_mutation_receipts").get().count,
    1,
  );
  assert.deepEqual(
    database.prepare(`
      SELECT status, receipt_id AS receiptId
      FROM ai_chat_tool_calls
      ORDER BY created_at, id
    `).all().map((row) => ({ ...row })),
    [
      { status: "committed", receiptId: "receipt-1" },
      { status: "replayed", receiptId: "receipt-1" },
    ],
  );
});

test("deleting a chat cascades its attempts, calls, and receipts", (t) => {
  const database = createTraceFixture(t);
  insertAttempt(database);
  insertReceipt(database);
  insertToolCall(database);

  database.exec("DELETE FROM ai_chats WHERE id = 'chat-1'");
  for (const table of [
    "ai_chat_assistant_attempts",
    "ai_chat_tool_calls",
    "ai_chat_tool_mutation_receipts",
  ]) {
    assert.equal(database.prepare(`SELECT count(*) AS count FROM ${table}`).get().count, 0);
  }
});
