import assert from "node:assert/strict";
import test from "node:test";
import { reportReply } from "../lib/ai-chat/reports.ts";
import { createFixture, hasCode } from "./helpers/learner-repositories.mjs";

test("deleting a chat removes everything hanging off it and never touches another user's chat", async (t) => {
  const { repository, sqlite } = createFixture(t);
  const chat = await repository.createChat("user-a", {
    targets: [{ source: "saved", phraseId: "phrase-shared", meaningMode: "all_saved" }],
    openingMessage: "Hello.",
  });
  const started = await repository.beginTurn("user-a", chat.id, {
    clientMessageId: "delete-1",
    content: "One turn.",
    practiceContext: [],
  });
  await repository.finishTurn("user-a", chat.id, "delete-1", {
    attemptId: started.attempt.id,
    content: "Done.",
    provider: "openrouter",
    model: "test/model",
  });
  const survivor = await repository.createChat("user-a", { openingMessage: "Keep me." });
  const foreign = await repository.createChat("user-b", { openingMessage: "Not yours." });

  await assert.rejects(repository.deleteChat("user-b", chat.id), hasCode("not_found"));
  await assert.rejects(repository.deleteChat("user-a", foreign.id), hasCode("not_found"));
  assert.ok(await repository.getChat("user-a", chat.id));
  assert.ok(await repository.getChat("user-b", foreign.id));

  await repository.deleteChat("user-a", chat.id);
  assert.equal(await repository.getChat("user-a", chat.id), null);
  await assert.rejects(repository.deleteChat("user-a", chat.id), hasCode("not_found"));

  const chatTables = sqlite.prepare(`
    SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'
  `).all().map((row) => row.name).filter((name) => (
    sqlite.prepare(`PRAGMA table_info(${name})`).all().some((column) => column.name === "chat_id")
  ));
  assert.ok(chatTables.length >= 4, "messages, practice items, attempts and tool traces reference chats");
  for (const table of chatTables) {
    assert.equal(
      sqlite.prepare(`SELECT count(*) AS count FROM ${table} WHERE chat_id = ?`).get(chat.id).count,
      0,
      table,
    );
  }
  assert.equal((await repository.getChat("user-a", survivor.id)).messages.length, 1);
  assert.equal((await repository.getChat("user-b", foreign.id)).messages.length, 1);
  assert.equal(sqlite.prepare("SELECT count(*) AS count FROM phrases WHERE id = 'phrase-shared'").get().count, 1);
  assert.deepEqual((await repository.listChats("user-a")).map((item) => item.id), [survivor.id]);
});

async function reportedChat({ database, repository, sqlite }) {
  const chat = await repository.createChat("user-a", { openingMessage: "Please flag this." });
  const messageId = chat.messages[0].id;
  const response = await reportReply(new Request("https://unmumble.test/api/ai/report", {
    method: "POST",
    headers: { Origin: "https://unmumble.test", "Content-Type": "application/json" },
    body: JSON.stringify({ chatId: chat.id, messageId }),
  }), database, "user-a");
  assert.equal(response.status, 200);
  const report = () => sqlite.prepare("SELECT * FROM feedback_submissions WHERE id = ?").get(`ai-report:${messageId}`);
  assert.ok(report());
  return { chat, report };
}

test("a turn committed immediately before deletion preserves the chat, attempt and report", async (t) => {
  const fixture = createFixture(t);
  const { database, repository, sqlite } = fixture;
  const { chat, report } = await reportedChat(fixture);
  const originalReport = report();
  let started;
  database.faults.interleave = {
    marker: "DELETE FROM ai_chats",
    action: async () => {
      started = await repository.beginTurn("user-a", chat.id, {
        clientMessageId: "race-start", content: "Still thinking.", practiceContext: [],
      });
    },
  };
  await assert.rejects(repository.deleteChat("user-a", chat.id), hasCode("turn_in_progress"));
  assert.equal(started.state, "created");
  await assert.rejects(repository.deleteChat("user-b", chat.id), hasCode("not_found"));
  const detail = await repository.getChat("user-a", chat.id);
  assert.deepEqual(detail.messages.map(({ id }) => id), [chat.messages[0].id, started.user.id, started.assistant.id]);
  assert.equal(sqlite.prepare("SELECT status FROM ai_chat_assistant_attempts WHERE id = ?")
    .get(started.attempt.id).status, "pending");
  assert.deepEqual(report(), originalReport);

  await repository.cancelTurn("user-a", chat.id, "race-start");
  await repository.deleteChat("user-a", chat.id);
  assert.equal(report(), undefined);
  await assert.rejects(repository.deleteChat("user-a", chat.id), hasCode("not_found"));
});

test("deletion after beginTurn checks ownership prevents the write and any vocabulary credit", async (t) => {
  const fixture = createFixture(t);
  const { database, repository, sqlite } = fixture;
  const { chat, report } = await reportedChat(fixture);
  database.faults.interleave = {
    marker: "INSERT INTO ai_chat_assistant_attempts",
    action: () => repository.deleteChat("user-a", chat.id),
  };
  await assert.rejects(repository.beginTurn("user-a", chat.id, {
    clientMessageId: "race-delete", content: "Practice run.", practiceContext: [],
  }), hasCode("not_found"));
  assert.equal(database.faults.interleave, null);
  assert.equal(await repository.getChat("user-a", chat.id), null);
  assert.equal(report(), undefined);
  for (const table of ["ai_chat_messages", "ai_chat_assistant_attempts", "progress_chat_words"]) {
    assert.equal(sqlite.prepare(`SELECT count(*) AS n FROM ${table}`).get().n, 0, table);
  }
});

test("a failure deleting the chat rolls back removal of its report", async (t) => {
  const fixture = createFixture(t);
  const { database, repository } = fixture;
  const { chat, report } = await reportedChat(fixture);
  const originalReport = report();
  database.faults.beforeSql = "DELETE FROM ai_chats";
  await assert.rejects(repository.deleteChat("user-a", chat.id), /Simulated D1 statement failure/);
  assert.ok(await repository.getChat("user-a", chat.id));
  assert.deepEqual(report(), originalReport);
});

test("a chat cannot be deleted while its reply is being generated", async (t) => {
  const { repository } = createFixture(t);
  const chat = await repository.createChat("user-a");
  const started = await repository.beginTurn("user-a", chat.id, {
    clientMessageId: "busy-1",
    content: "Still thinking.",
    practiceContext: [],
  });

  await assert.rejects(repository.deleteChat("user-a", chat.id), hasCode("turn_in_progress"));
  assert.ok(await repository.getChat("user-a", chat.id));
  await repository.cancelTurn("user-a", chat.id, "busy-1");
  await repository.deleteChat("user-a", chat.id);
  assert.equal(await repository.getChat("user-a", chat.id), null);
  assert.ok(started.attempt.id);
});
