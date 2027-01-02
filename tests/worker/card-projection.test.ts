/// <reference types="@cloudflare/vitest-plugin/types" />
import { applyD1Migrations, type D1Migration } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { beforeAll, beforeEach, expect, it } from "vitest";
import { agentTools } from "@/lib/agent-tools";
import { readCard, readCardPage } from "@/lib/agent-tools/cards";
import { createChatWithVocabularyOpening } from "@/lib/ai-chat/chat-creation";
import { createAiChatRepository } from "@/lib/ai-chat/repository";
import { createAiChatToolExecutor, createAiChatToolTraceRepository } from "@/lib/ai-chat/tool-trace";
import { createAiChatTools } from "@/lib/ai-chat/tools";
import { editPracticePhrase, readPracticePhrase } from "@/lib/vocabulary/edit-practice-phrase";
import { createVocabularyRepository } from "@/lib/vocabulary/repository";
import { getReviewBoard, recordPracticeReviews } from "@/lib/vocabulary/spaced-repetition";

const db = env.DB;
const user = { subject: "reader", email: "reader@example.org", name: "Reader" };
const userId = user.subject;
const phraseId = "projection";
const time = "2026-12-01T10:00:00.000Z";
const shared = { translation: "catalog meaning", context: "catalog example" };
const cleared = { translation: "", context: "", activeMeaningId: null };

beforeAll(async () => {
  await applyD1Migrations(db, (env as Env & { TEST_MIGRATIONS: D1Migration[] }).TEST_MIGRATIONS);
  await db.prepare("INSERT INTO users (id, created_at, updated_at) VALUES ('reader', 0, 0), ('other', 0, 0)").run();
});

beforeEach(async () => {
  await db.batch([
    db.prepare("DELETE FROM phrases WHERE id = ?").bind(phraseId),
    db.prepare(`
      INSERT INTO phrases (id, text, pattern, source_type, translation, context, created_at, updated_at)
      VALUES (?, 'a phrase', '', 'preset', ?, ?, ?, ?)
    `).bind(phraseId, shared.translation, shared.context, time, time),
    db.prepare(`
      INSERT INTO phrase_progress (user_id, phrase_id, status, created_at, updated_at)
      VALUES ('reader', ?, 'learning_now', ?, ?), ('other', ?, 'learning_now', ?, ?)
    `).bind(phraseId, time, time, phraseId, time, time),
  ]);
});

it("refreshes get_phrase and list_phrases after clearing, leaving the saved conversation intact", async () => {
  const chats = createAiChatRepository(db);
  const traces = createAiChatToolTraceRepository(db);
  const vocabulary = createVocabularyRepository(db);
  const open = () => createChatWithVocabularyOpening({
    chatRepository: chats, vocabularyRepository: vocabulary, userId, targets: [], nativeLanguage: "ru", catalog: undefined,
  });
  const chat = await open();
  expect(chat.messages[0].content).toContain(shared.translation);

  async function readInTurn(clientMessageId: string) {
    const turn = await chats.beginTurn(userId, chat.id, {
      clientMessageId, content: "Read the current translation.", practiceContext: [],
    });
    const attemptId = turn.attempt!.id;
    const executor = createAiChatToolExecutor(traces, {
      userId, chatId: chat.id, attemptId, userMessageId: turn.user.id, assistantMessageId: turn.assistant.id,
    });
    const tools = createAiChatTools(agentTools({ db, user, origin: "https://unmumble.test", canUseExamples: true }), executor);
    const call = (name: string, input: object) => tools[name].execute!(input, {
      toolCallId: clientMessageId + "-" + name, messages: [], context: {},
    });
    const detail = await call("get_phrase", { phraseId });
    const list = await call("list_phrases", { query: "a phrase" });
    // Persist the tool's answer as a deterministic assistant reply, without a model.
    await chats.finishTurn(userId, chat.id, clientMessageId, {
      attemptId, content: detail.translation || "No active translation.", provider: "test", model: "test/model",
      terminal: { termination: "provider_finish", finishReason: "stop" },
    });
    return { detail, list };
  }

  const before = await readInTurn("before-clear");
  expect(before.detail).toMatchObject({ ok: true, phraseId, ...shared });
  expect(before.list).toMatchObject({ ok: true, entries: [{ phraseId, ...shared }] });
  const history = await chats.getCanonicalHistory(userId, chat.id);
  expect(history).toHaveLength(3);
  expect(history.at(-1)?.content).toBe(shared.translation);

  const current = await readPracticePhrase(db, userId, phraseId);
  expect(await editPracticePhrase(db, userId, current!, { text: current!.text, translation: "" })).toBe(phraseId);
  expect(await chats.getCanonicalHistory(userId, chat.id)).toEqual(history);
  const after = await readInTurn("after-clear");
  expect(after.detail).toMatchObject({ ok: true, phraseId, ...cleared });
  expect(after.list).toMatchObject({ ok: true, entries: [{ phraseId, ...cleared }] });
  expect(JSON.stringify(after)).not.toContain(shared.translation);
  expect(after.detail.activeVersion).not.toBe(before.detail.activeVersion);
  const updated = await chats.getCanonicalHistory(userId, chat.id);
  expect(updated.slice(0, history.length)).toEqual(history);
  expect(updated.at(-1)?.content).toBe("No active translation.");
  expect(await readCard(db, "other", phraseId)).toMatchObject(shared);

  // The opening is a summary of saved meanings, including the shared catalog value.
  expect((await open()).messages[0].content).toEqual(chat.messages[0].content);
});

const first = { translation: "first", context: "first example", activeMeaningId: "personal-1" };
const second = { translation: "second", context: "second example", activeMeaningId: "personal-2" };

it.each([
  { source: "preset", selection: null, active: first },
  { source: "custom", selection: null, active: { ...shared, activeMeaningId: "legacy:projection" } },
  { source: "preset", selection: "personal-2", active: second },
  { source: "custom", selection: "personal-2", active: second },
  { source: "preset", selection: "", active: cleared },
  { source: "custom", selection: "", active: cleared },
])("preserves Practice, active and saved views for $source with selection '$selection'", async ({ source, selection, active }) => {
  await db.batch([
    db.prepare("UPDATE phrases SET source_type = ?, owner_id = ? WHERE id = ?")
      .bind(source, source === "custom" ? userId : null, phraseId),
    ...[first, second].map(item => db.prepare(`
      INSERT INTO phrase_meanings (id, user_id, phrase_id, translation, normalized_translation, context, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `).bind(item.activeMeaningId, userId, phraseId, item.translation, item.translation, item.context, time, time)),
    db.prepare("UPDATE phrase_progress SET practice_meaning_id = ? WHERE user_id = ? AND phrase_id = ?")
      .bind(selection, userId, phraseId),
  ]);
  expect(await readPracticePhrase(db, userId, phraseId)).toMatchObject({
    translation: active.translation, context: selection === "" ? shared.context : active.context,
  });
  expect(await readCard(db, userId, phraseId)).toMatchObject(active);
  expect((await readCardPage(db, userId, {})).entries).toMatchObject([active]);
  if (selection === "") {
    for (const query of [first.translation, second.translation, shared.translation, shared.context]) {
      expect((await readCardPage(db, userId, { query })).entries).toEqual([]);
    }
  }
  const visible = { translation: active.translation, context: active.context };
  const now = new Date(time);
  expect((await getReviewBoard(db, userId, now)).unpracticed).toMatchObject([visible]);
  await recordPracticeReviews(db, userId, [{ phraseId, rating: "good" }], now);
  expect((await getReviewBoard(db, userId, now)).upcoming).toMatchObject([visible]);

  const repository = createVocabularyRepository(db);
  const all = [shared.translation, first.translation, second.translation];
  const entry = await repository.getEntry(userId, phraseId);
  expect(entry?.meanings.map(item => item.translation)).toEqual(all);
  expect(await repository.listRecent(userId)).toEqual([entry]);
  expect((await repository.listMeanings(userId, phraseId))?.meanings.map(item => item.translation)).toEqual(all);
  expect((await repository.searchPage(userId, { query: first.translation })).entries).toEqual([entry]);
  const other = await repository.getEntry("other", phraseId);
  expect(other?.meanings.map(item => item.translation) ?? []).toEqual(source === "preset" ? [shared.translation] : []);
});
