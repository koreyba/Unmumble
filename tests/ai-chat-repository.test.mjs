import assert from "node:assert/strict";
import test from "node:test";
import { createFixture, hasCode } from "./helpers/learner-repositories.mjs";

test("create, list, and get expose only owned chats with empty or multiple targets", async (t) => {
  const { repository } = createFixture(t);
  const empty = await repository.createChat("user-a");
  const initialized = await repository.createChat("user-a", {
    targets: [
      { source: "saved", phraseId: "phrase-shared", meaningMode: "all_saved" },
      { source: "ad_hoc", text: "make it up", meaningMode: "explore" },
    ],
  });
  const foreign = await repository.createChat("user-b", {
    targets: [{ source: "saved", phraseId: "phrase-b", meaningMode: "all_saved" }],
  });

  assert.equal(empty.targets.length, 0);
  assert.deepEqual(initialized.targets.map(({ text, meaningMode }) => ({ text, meaningMode })), [
    { text: "run", meaningMode: "all_saved" },
    { text: "make it up", meaningMode: "explore" },
  ]);
  assert.match(initialized.title, /run/i);
  assert.deepEqual((await repository.listChats("user-a")).map((chat) => chat.id), [initialized.id, empty.id]);
  assert.deepEqual(await repository.getChatSummary("user-a", initialized.id), {
    id: initialized.id,
    title: initialized.title,
    explanationLanguage: "ru",
    targetCount: 2,
    messageCount: 0,
    preview: "",
    createdAt: initialized.createdAt,
    updatedAt: initialized.updatedAt,
  });
  assert.equal(await repository.getChatSummary("user-b", initialized.id), null);
  assert.equal(await repository.getChat("user-a", foreign.id), null);
  assert.equal(await repository.getChat("user-b", initialized.id), null);
  assert.equal((await repository.getChat("user-a", initialized.id)).messages.length, 0);
});

test("chat creation can persist a deterministic assistant opening without a model turn", async (t) => {
  const { repository } = createFixture(t);
  const chat = await repository.createChat("user-a", {
    openingMessage: "Последние 1 добавленных слов и фраз:\n\n1. run — бежать",
  });

  assert.equal(chat.messageCount, 1);
  assert.deepEqual(chat.messages.map((message) => ({
    role: message.role,
    sequence: message.sequence,
    content: message.content,
    status: message.status,
    practiceContext: message.practiceContext,
    provider: message.provider,
    model: message.model,
  })), [{
    role: "assistant",
    sequence: 1,
    content: "Последние 1 добавленных слов и фраз:\n\n1. run — бежать",
    status: "complete",
    practiceContext: [],
    provider: null,
    model: null,
  }]);
});

test("chat creation recovers its exact committed payload after an ambiguous D1 response", async (t) => {
  const { database, repository, sqlite } = createFixture(t);
  const fault = database.faults.loseResponseWhen("SELECT 1 FROM ai_chats WHERE user_id = 'user-a'");

  sqlite.exec("UPDATE users SET native_language = 'uk' WHERE id = 'user-a'");
  const chat = await repository.createChat("user-a", {
    targets: [
      { source: "saved", phraseId: "phrase-shared", meaningMode: "all_saved" },
      { source: "ad_hoc", text: "break even", meaningMode: "explore" },
    ],
    explanationLanguage: "uk",
    openingMessage: "A deterministic opening.",
  });

  assert.equal(fault.hits, 1);
  assert.equal(chat.id, "chat-1");
  assert.equal(chat.explanationLanguage, "uk");
  assert.deepEqual(chat.targets.map(({ id, phraseId, text, meaningMode }) => ({
    id,
    phraseId,
    text,
    meaningMode,
  })), [
    { id: "target-2", phraseId: "phrase-shared", text: "run", meaningMode: "all_saved" },
    { id: "target-3", phraseId: null, text: "break even", meaningMode: "explore" },
  ]);
  assert.deepEqual(chat.messages.map(({ id, clientMessageId, content, status }) => ({
    id,
    clientMessageId,
    content,
    status,
  })), [{
    id: "message-4",
    clientMessageId: "opening:chat-1",
    content: "A deterministic opening.",
    status: "complete",
  }]);
  assert.equal(sqlite.prepare("SELECT count(*) AS count FROM ai_chats").get().count, 1);
  assert.equal(sqlite.prepare("SELECT count(*) AS count FROM ai_chat_practice_items").get().count, 2);
  assert.equal(sqlite.prepare("SELECT count(*) AS count FROM ai_chat_messages").get().count, 1);
});

test("chat creation never treats an unrelated generated-ID collision as its own commit", async (t) => {
  const { repository, sqlite } = createFixture(t);
  sqlite.prepare(`
    INSERT INTO ai_chats (
      id, user_id, title, explanation_language, created_at, updated_at
    ) VALUES ('chat-1', 'user-a', 'Pre-existing collision', 'en', ?, ?)
  `).run("2026-08-29T09:00:00.000Z", "2026-08-29T09:00:00.000Z");

  await assert.rejects(
    repository.createChat("user-a", { openingMessage: "Must not be replayed." }),
    /UNIQUE constraint failed/,
  );
  assert.deepEqual({ ...sqlite.prepare(`
    SELECT title, explanation_language, created_at, updated_at
    FROM ai_chats WHERE id = 'chat-1'
  `).get() }, {
    title: "Pre-existing collision",
    explanation_language: "en",
    created_at: "2026-08-29T09:00:00.000Z",
    updated_at: "2026-08-29T09:00:00.000Z",
  });
  assert.equal(sqlite.prepare("SELECT count(*) AS count FROM ai_chat_messages").get().count, 0);
});

test("renaming trims, bounds, keeps the ordering timestamp, and stays owner scoped", async (t) => {
  const { repository } = createFixture(t);
  const chat = await repository.createChat("user-a");
  const other = await repository.createChat("user-b");

  const renamed = await repository.renameChat("user-a", chat.id, "  My   resilient\n practice  ");
  assert.equal(renamed.title, "My resilient practice");
  assert.equal(renamed.updatedAt, chat.updatedAt);
  assert.equal((await repository.getChat("user-a", chat.id)).title, "My resilient practice");
  const bounded = await repository.renameChat("user-a", chat.id, "x".repeat(140));
  assert.equal([...bounded.title].length, 100);

  await assert.rejects(repository.renameChat("user-b", chat.id, "Stolen"), hasCode("not_found"));
  await assert.rejects(repository.renameChat("user-a", other.id, "Stolen"), hasCode("not_found"));
  assert.equal((await repository.getChat("user-a", chat.id)).title, bounded.title);
  assert.equal((await repository.getChat("user-b", other.id)).title, other.title);
});
