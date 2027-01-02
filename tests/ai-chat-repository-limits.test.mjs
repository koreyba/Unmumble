import assert from "node:assert/strict";
import test from "node:test";
import * as repositoryModule from "../lib/ai-chat/repository.ts";
import { aiChatRouteErrorResponse } from "../lib/ai-chat/http.ts";
import { aiChatApiError } from "../lib/ai-chat/client-http.ts";
import { withLearningLanguage } from "../lib/learning-context.ts";
import { createFixture, hasCode } from "./helpers/learner-repositories.mjs";

test("chat aggregate limits are explicit and server enforced", async (t) => {
  assert.equal(repositoryModule.AI_CHAT_ACCOUNT_LIMIT, 100);
  assert.equal(repositoryModule.AI_CHAT_LIST_LIMIT, 100);
  assert.equal(repositoryModule.AI_CHAT_MESSAGE_LIST_LIMIT, 200);

  const { repository, sqlite } = createFixture(t);
  const insertChat = sqlite.prepare(`
    INSERT INTO ai_chats (
      id, user_id, title, explanation_language, created_at, updated_at
    ) VALUES (?, 'user-a', ?, 'ru', ?, ?)
  `);
  for (let index = 0; index < repositoryModule.AI_CHAT_ACCOUNT_LIMIT - 1; index += 1) {
    const timestamp = new Date(Date.parse("2026-08-29T09:00:00.000Z") + index).toISOString();
    insertChat.run(`seed-chat-${index}`, `Seed ${index}`, timestamp, timestamp);
  }

  const lastAllowed = await repository.createChat("user-a", {
    openingMessage: "Последние слова готовы к практике.",
  });
  assert.equal(lastAllowed.messageCount, 1);
  await assert.rejects(
    repository.createChat("user-a", {
      targets: [{ source: "ad_hoc", text: "overflow", meaningMode: "explore" }],
      openingMessage: "This must not be persisted.",
    }),
    hasCode("chat_limit_reached"),
  );
  await withLearningLanguage("de", async () => {
    assert.deepEqual(await repository.listChats("user-a"), []);
    const response = await repository.createChat("user-a").catch(aiChatRouteErrorResponse);
    assert.equal(response.status, 409);
    const payload = await response.json();
    assert.equal(payload.error.code, "chat_limit_reached");
    assert.equal(aiChatApiError(payload), "chat.accountLimit");
  });
  assert.equal(
    sqlite.prepare("SELECT count(*) AS count FROM ai_chats WHERE user_id = 'user-a'").get().count,
    repositoryModule.AI_CHAT_ACCOUNT_LIMIT,
  );
  assert.equal(
    sqlite.prepare("SELECT count(*) AS count FROM ai_chat_practice_items").get().count,
    0,
  );
  assert.equal(
    sqlite.prepare("SELECT count(*) AS count FROM ai_chat_messages").get().count,
    1,
  );

  insertChat.run(
    "raw-overflow-chat",
    "Newest raw row",
    "2026-08-29T12:00:00.000Z",
    "2026-08-29T12:00:00.000Z",
  );
  const listed = await repository.listChats("user-a");
  assert.equal(listed.length, repositoryModule.AI_CHAT_LIST_LIMIT);
  assert.equal(listed[0].id, "raw-overflow-chat");
  assert.equal(listed.some((chat) => chat.id === "seed-chat-0"), false);
});

test("concurrent chat creation cannot race past the per-account cap", async (t) => {
  const { repository, sqlite } = createFixture(t);
  const insertChat = sqlite.prepare(`
    INSERT INTO ai_chats (
      id, user_id, title, explanation_language, created_at, updated_at
    ) VALUES (?, 'user-a', ?, 'ru', ?, ?)
  `);
  for (let index = 0; index < repositoryModule.AI_CHAT_ACCOUNT_LIMIT - 1; index += 1) {
    const timestamp = new Date(Date.parse("2026-08-29T09:00:00.000Z") + index).toISOString();
    insertChat.run(`race-seed-${index}`, `Race seed ${index}`, timestamp, timestamp);
  }

  const attempts = await Promise.allSettled([
    repository.createChat("user-a", { openingMessage: "First contender." }),
    repository.createChat("user-a", { openingMessage: "Second contender." }),
  ]);
  assert.deepEqual(
    attempts.map((attempt) => attempt.status).sort(),
    ["fulfilled", "rejected"],
  );
  assert.equal(
    attempts.find((attempt) => attempt.status === "rejected").reason.code,
    "chat_limit_reached",
  );
  assert.equal(
    sqlite.prepare("SELECT count(*) AS count FROM ai_chats WHERE user_id = 'user-a'").get().count,
    repositoryModule.AI_CHAT_ACCOUNT_LIMIT,
  );
  assert.equal(
    sqlite.prepare("SELECT count(*) AS count FROM ai_chat_messages").get().count,
    1,
  );

  const otherOwner = await repository.createChat("user-b");
  assert.equal(otherOwner.id.length > 0, true);
});
