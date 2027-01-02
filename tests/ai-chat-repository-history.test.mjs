import assert from "node:assert/strict";
import test from "node:test";
import * as repositoryModule from "../lib/ai-chat/repository.ts";
import { createFixture, hasCode } from "./helpers/learner-repositories.mjs";

test("chat restoration returns only the latest bounded messages in chronological order", async (t) => {
  assert.equal(repositoryModule.AI_CHAT_MESSAGE_LIST_LIMIT, 200);
  const { repository, sqlite } = createFixture(t);
  const chat = await repository.createChat("user-a");
  const insertMessage = sqlite.prepare(`
    INSERT INTO ai_chat_messages (
      id, chat_id, role, sequence, content, status, practice_context_json,
      client_message_id, provider, model, usage_json, error_code, created_at, updated_at
    ) VALUES (?, ?, 'assistant', ?, ?, 'complete', '[]', ?,
      'openrouter', 'internal/model', '{"inputTokens":1}', NULL, ?, ?)
  `);
  for (let sequence = 1; sequence <= repositoryModule.AI_CHAT_MESSAGE_LIST_LIMIT + 2; sequence += 1) {
    const timestamp = new Date(Date.parse("2026-08-29T12:00:00.000Z") + sequence).toISOString();
    insertMessage.run(
      `bounded-message-${sequence}`,
      chat.id,
      sequence,
      `Message ${sequence}`,
      `bounded-client-${sequence}`,
      timestamp,
      timestamp,
    );
  }

  const restored = await repository.getChat("user-a", chat.id);
  assert.equal(restored.messageCount, repositoryModule.AI_CHAT_MESSAGE_LIST_LIMIT + 2);
  assert.equal(restored.messages.length, repositoryModule.AI_CHAT_MESSAGE_LIST_LIMIT);
  assert.deepEqual(
    restored.messages.map((message) => message.sequence),
    Array.from(
      { length: repositoryModule.AI_CHAT_MESSAGE_LIST_LIMIT },
      (_, index) => index + 3,
    ),
  );
});

test("canonical history is ordered, bounded, and excludes unfinished assistant rows", async (t) => {
  const { repository, sqlite } = createFixture(t);
  const chat = await repository.createChat("user-a");

  const firstTurn = await repository.beginTurn("user-a", chat.id, {
    clientMessageId: "turn-1",
    content: "Give me an example.",
    practiceContext: [{ text: "run", meaningMode: "all_saved" }],
  });
  await repository.finishTurn("user-a", chat.id, "turn-1", {
    attemptId: firstTurn.attempt.id,
    content: "I run every morning.",
    provider: "openrouter",
    model: "test/model",
    usage: { inputTokens: 10, outputTokens: 6 },
  });
  const secondTurn = await repository.beginTurn("user-a", chat.id, {
    clientMessageId: "turn-2",
    content: "Another one.",
    practiceContext: [],
  });
  await repository.failTurn(
    "user-a",
    chat.id,
    "turn-2",
    "provider_timeout",
    secondTurn.attempt.id,
  );
  await repository.beginTurn("user-a", chat.id, {
    clientMessageId: "turn-3",
    content: "Explain the first sentence.",
    practiceContext: [],
  });

  assert.deepEqual((await repository.getCanonicalHistory("user-a", chat.id)).map(({ role, content }) => ({ role, content })), [
    { role: "user", content: "Give me an example." },
    { role: "assistant", content: "I run every morning." },
  ]);
  assert.deepEqual(
    (await repository.getCanonicalHistory("user-a", chat.id, { excludeClientMessageId: "turn-2" }))
      .map(({ content }) => content),
    ["Give me an example.", "I run every morning."],
  );
  assert.deepEqual(
    (await repository.getCanonicalHistory("user-a", chat.id, { beforeSequence: 5 }))
      .map(({ content }) => content),
    ["Give me an example.", "I run every morning."],
  );
  await assert.rejects(
    repository.getCanonicalHistory("user-b", chat.id),
    hasCode("not_found"),
  );

  const boundedChat = await repository.createChat("user-a");
  const insert = sqlite.prepare(`
    INSERT INTO ai_chat_messages (
      id, chat_id, role, sequence, content, status, practice_context_json,
      client_message_id, created_at, updated_at
    ) VALUES
      (?, ?, 'user', ?, ?, 'complete', '[]', ?,
        '2026-08-29T12:00:00.000Z', '2026-08-29T12:00:00.000Z'),
      (?, ?, 'assistant', ?, ?, 'complete', '[]', ?,
        '2026-08-29T12:00:00.000Z', '2026-08-29T12:00:00.000Z')
  `);
  for (let index = 1; index <= 45; index += 1) {
    insert.run(
      `bounded-user-${index}`, boundedChat.id, (index * 2) - 1, `bulk ${index}`, `bounded-${index}`,
      `bounded-assistant-${index}`, boundedChat.id, index * 2, `answer ${index}`, `bounded-${index}`,
    );
  }
  const bounded = await repository.getCanonicalHistory("user-a", boundedChat.id);
  assert.equal(bounded.length, 40);
  assert.equal(bounded[0].content, "bulk 26");
  assert.equal(bounded.at(-1).content, "answer 45");
});

test("generation reads current preferences and keeps every ownership check on the public methods", async (t) => {
  const { repository, sqlite } = createFixture(t);
  const chat = await repository.createChat("user-a", { explanationLanguage: "de" });
  const input = { clientMessageId: "private", content: "Try.", practiceContext: [] };
  assert.deepEqual(await repository.getGenerationSettings("user-a", chat.id), {
    explanationLanguage: "ru", preferredName: "A", customization: { mixEnglish: true, englishLevel: null },
  });
  sqlite.exec("UPDATE users SET preferred_name = 'Alex' WHERE id = 'user-a'");
  assert.equal((await repository.getGenerationSettings("user-a", chat.id)).preferredName, "Alex");
  assert.equal(await repository.getGenerationSettings("user-b", chat.id), null);
  assert.equal(await repository.getChatSummary("user-b", chat.id), null);
  for (const [user, id] of [["user-b", chat.id], ["user-a", "missing"]]) {
    await assert.rejects(repository.getCurrentPracticeItems(user, id), hasCode("not_found"));
    await assert.rejects(repository.replacePracticeItems(user, id, []), hasCode("not_found"));
    await assert.rejects(repository.getCanonicalHistory(user, id), hasCode("not_found"));
    await assert.rejects(repository.beginTurn(user, id, input), hasCode("not_found"));
  }
  assert.equal((await repository.getChatSummary("user-a", chat.id)).messageCount, 0);
});

test("chat lists carry a plain-text preview of the latest message without a schema change", async (t) => {
  const { repository } = createFixture(t);
  const chat = await repository.createChat("user-a", {
    openingMessage: "## Welcome\n\nPick a **word** to practise.",
  });
  assert.equal((await repository.listChats("user-a"))[0].preview, "Welcome Pick a word to practise.");
  assert.equal((await repository.getChat("user-a", chat.id)).preview, "Welcome Pick a word to practise.");

  const started = await repository.beginTurn("user-a", chat.id, {
    clientMessageId: "preview-1",
    content: "Teach me *resilient*.",
    practiceContext: [],
  });
  assert.equal((await repository.listChats("user-a"))[0].preview, "Teach me resilient.");
  await repository.finishTurn("user-a", chat.id, "preview-1", {
    attemptId: started.attempt.id,
    content: "See [Cambridge](https://dictionary.cambridge.org) and `robust`:\n\n```js\nignored()\n```\n- **bounce back**",
    provider: "openrouter",
    model: "test/model",
  });
  assert.equal(
    (await repository.getChatSummary("user-a", chat.id)).preview,
    "See Cambridge and robust: bounce back",
  );
  assert.equal((await repository.listChats("user-b")).length, 0);
});

test("preview flattening is bounded, plain, and safe for empty input", () => {
  const { toChatPreview } = repositoryModule;
  assert.equal(toChatPreview(""), "");
  assert.equal(toChatPreview(null), "");
  assert.equal(toChatPreview("a\n\n  b\t c"), "a b c");
  assert.equal(toChatPreview("snake_case stays _emphasis_"), "snake_case stays emphasis");
  const long = toChatPreview("word ".repeat(80));
  assert.equal([...long].length, 120);
  assert.ok(long.endsWith("…"));
});
