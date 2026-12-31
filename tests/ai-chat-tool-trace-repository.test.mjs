import assert from "node:assert/strict";
import test from "node:test";
import * as toolTraceModule from "../lib/ai-chat/tool-trace.ts";
import { createTraceRepositoryFixture } from "./helpers/tool-trace.mjs";

test("tool trace executor exposes durable attempt, invocation, and receipt operations", () => {
  assert.equal(
    typeof toolTraceModule.createAiChatToolTraceRepository,
    "function",
    "lib/ai-chat/tool-trace.ts must export createAiChatToolTraceRepository",
  );
});

test("list continuation is owner-scoped, excludes failed turns and follows the latest list", async (t) => {
  const fixture = createTraceRepositoryFixture(t);
  const executor = toolTraceModule.createAiChatToolExecutor(
    fixture.trace,
    fixture.context,
  );
  const cursor = { phraseId: "phrase-9" };
  const call = (providerToolCallId, toolName, args, result) => executor.execute({
    providerToolCallId, toolName, args, run: async () => ({ ok: true, ...result }),
  });
  await call("page-1", "list_phrases", { category: "learned" }, { items: [], nextCursor: cursor });
  fixture.setNow("2026-08-29T10:00:31Z");
  await call("no-pages", "get_vocabulary_stats", {}, { total: 1 });

  const read = (userId = "user-1") => fixture.trace.readLatestListContinuation(userId, "chat-1");
  assert.equal(await read(), null);
  const complete = () => fixture.sqlite.exec(`
    UPDATE ai_chat_messages
    SET status = 'complete', content = 'Listed vocabulary.'
    WHERE id = 'assistant-message-1';
    UPDATE ai_chat_assistant_attempts
    SET status = 'complete', completed_at = '2026-08-29T10:00:40Z'
    WHERE id = 'attempt-1';
  `);
  complete();
  assert.deepEqual(await read(), { tool: "list_phrases", input: { category: "learned", cursor } });
  assert.equal(await read("foreign-user"), null);
});

test("a list that reached its last page has no continuation", async (t) => {
  const fixture = createTraceRepositoryFixture(t);
  const executor = toolTraceModule.createAiChatToolExecutor(fixture.trace, fixture.context);
  for (const [index, nextCursor] of [{ phraseId: "phrase-9" }, null].entries()) {
    fixture.setNow(`2026-08-29T10:00:3${index}Z`);
    await executor.execute({
      providerToolCallId: `page-${index}`,
      toolName: "list_phrases",
      args: {},
      run: async () => ({ ok: true, items: [], nextCursor }),
    });
  }
  fixture.sqlite.exec(`
    UPDATE ai_chat_messages SET status = 'complete', content = 'Done.' WHERE id = 'assistant-message-1';
    UPDATE ai_chat_assistant_attempts
    SET status = 'complete', completed_at = '2026-08-29T10:00:40Z' WHERE id = 'attempt-1';
  `);
  assert.equal(await fixture.trace.readLatestListContinuation("user-1", "chat-1"), null);
});

test("an expired pending lease cannot begin a tool invocation", async (t) => {
  const fixture = createTraceRepositoryFixture(t);
  fixture.setNow("2026-08-29T10:01:00Z");
  const executor = toolTraceModule.createAiChatToolExecutor(
    fixture.trace,
    fixture.context,
  );

  const result = await executor.execute({
    providerToolCallId: "expired-before-call",
    toolName: "list_phrases",
    args: { limit: 5 },
    run: async () => ({ ok: true, entries: [] }),
  });

  assert.deepEqual(result, { ok: false, error: "stale_attempt" });
  assert.equal(fixture.sqlite.prepare(
    "SELECT count(*) AS count FROM ai_chat_tool_calls",
  ).get().count, 0);
});

test("a tool result cannot finish after its attempt lease expires", async (t) => {
  const fixture = createTraceRepositoryFixture(t);
  const executor = toolTraceModule.createAiChatToolExecutor(
    fixture.trace,
    fixture.context,
  );

  const result = await executor.execute({
    providerToolCallId: "expired-before-finish",
    toolName: "list_phrases",
    args: { limit: 5 },
    run: async () => {
      fixture.setNow("2026-08-29T10:01:00Z");
      return { ok: true, entries: [] };
    },
  });

  assert.deepEqual(result, { ok: false, error: "stale_attempt" });
  assert.deepEqual({ ...fixture.sqlite.prepare(`
    SELECT status, error_code FROM ai_chat_tool_calls
    WHERE provider_tool_call_id = 'expired-before-finish'
  `).get() }, { status: "rejected", error_code: "stale_attempt" });
});
