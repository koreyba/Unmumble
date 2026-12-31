/// <reference types="@cloudflare/vitest-plugin/types" />

import { env } from "cloudflare:workers";
import { applyD1Migrations, type D1Migration } from "cloudflare:test";
import { expect, it } from "vitest";
import { createAiChatRepository } from "@/lib/ai-chat/repository";
import { stalePendingTurnRecoveryStatements } from "@/lib/ai-chat/repository/recover-turns";

it("expires only the owner's pending lease without reading earlier attempts", async () => {
  const { DB, TEST_MIGRATIONS } = env as Env & { TEST_MIGRATIONS: D1Migration[] };
  await applyD1Migrations(DB, TEST_MIGRATIONS);
  await DB.prepare("INSERT INTO users (id, created_at, updated_at) VALUES ('alice', 'x', 'x')").run();
  const now = "2026-12-01T10:00:00.000Z";
  const repository = createAiChatRepository(DB, { now: () => now });
  const chat = await repository.createChat("alice");
  const turn = await repository.beginTurn("alice", chat.id, {
    clientMessageId: "study", content: "Try again", practiceContext: [],
  });
  const id = turn.attempt!.id;
  await DB.prepare("UPDATE ai_chat_assistant_attempts SET attempt_number = 257 WHERE id = ?").bind(id).run();
  await DB.prepare(`
    WITH RECURSIVE history(n) AS (SELECT 1 UNION ALL SELECT n + 1 FROM history WHERE n < 256)
    INSERT INTO ai_chat_assistant_attempts (
      id, user_id, chat_id, user_message_id, assistant_message_id, attempt_number,
      status, lease_expires_at, created_at, updated_at
    )
    SELECT 'old-' || n, user_id, chat_id, user_message_id, assistant_message_id, n,
           'failed', lease_expires_at, created_at, updated_at
    FROM ai_chat_assistant_attempts, history WHERE id = ?
  `).bind(id).run();
  const later = "2026-12-02T10:00:00.000Z";
  const expire = async (user: string, timestamp: string) => {
    const [lease] = stalePendingTurnRecoveryStatements(DB, user, chat.id, timestamp);
    return (await lease.run()).meta;
  };
  expect((await expire("bob", later)).changes).toBe(0);
  const live = await expire("alice", now);
  const expired = await expire("alice", later);
  const replay = await expire("alice", later);
  expect([live.changes, expired.changes, replay.changes]).toEqual([0, 1, 0]);
  expect(await DB.prepare("SELECT status FROM ai_chat_assistant_attempts WHERE id = ?").bind(id).first("status"))
    .toBe("expired");
  expect(Math.max(live.rows_read, expired.rows_read, replay.rows_read)).toBeLessThan(16);
});
