import de from "../locales/de.json" with { type: "json" };
import assert from "node:assert/strict";
import test from "node:test";
import { createTraceRepositoryFixture } from "./helpers/tool-trace.mjs";
import { createFixture, hasCode } from "./helpers/learner-repositories.mjs";
import { learningLanguage, withLearningLanguage } from "../lib/learning-context.ts";
import { buildVocabularyOpeningMessage } from "../lib/ai-chat/vocabulary-opening.ts";
import { buildAiChatPrompt } from "../lib/ai-chat/prompts/vocabulary-practice.ts";
import { createAiChatTools } from "../lib/ai-chat/tools.ts";
import { parseActivity } from "../lib/ai-chat/exercise/templates/model.ts";
import { speechPlan } from "../lib/dictation/catalog.ts";
import { prepareAiChatMessageRequest } from "../lib/ai-chat/client.ts";
import { readGenerateMessagePayload } from "../lib/ai-chat/api-contracts.ts";
import { z } from "zod";

test("the same account can only list, open and change chats in the selected course", async t => {
  const { repository, sqlite } = createFixture(t);
  const user = "user-a";
  const en = await repository.createChat(user, { openingMessage: "English intro" });
  sqlite.exec("UPDATE users SET native_language = 'uk' WHERE id = 'user-a'");
  const de = await withLearningLanguage("de", () => repository.createChat(user, { openingMessage: "Guten Tag!" }));
  assert.equal(de.explanationLanguage, "uk");
  assert.equal(de.title, "Neue Wortschatzübung");
  assert.equal(en.explanationLanguage, "ru");
  await Promise.all([[en, de, "en"], [de, en, "de"]].map(([own, other, code]) => withLearningLanguage(code, async () => {
    assert.deepEqual((await repository.listChats(user)).map(item => item.id), [own.id]);
    assert.deepEqual(await repository.getChat(user, own.id), own);
    assert.equal(await repository.getChat(user, other.id), null);
    assert.equal(await repository.getGenerationSettings(user, other.id), null);
    assert.equal(await repository.getChatSummary(user, other.id), null);
    await assert.rejects(repository.getCanonicalHistory(user, other.id), hasCode("not_found"));
    await assert.rejects(repository.replacePracticeItems(user, other.id, []), hasCode("not_found"));
    await assert.rejects(repository.renameChat(user, other.id, "Changed"), hasCode("not_found"));
    await assert.rejects(repository.deleteChat(user, other.id), hasCode("not_found"));
    await assert.rejects(repository.beginTurn(user, other.id, {
      clientMessageId: "foreign", content: "Try.", practiceContext: [],
    }), hasCode("not_found"));
  })));
  await withLearningLanguage("de", () => assert.rejects(repository.createChat(user, {
    targets: [{ source: "saved", phraseId: "phrase-shared", meaningMode: "all_saved" }],
  }), hasCode("invalid_target")));
  const plan = sqlite.prepare(`EXPLAIN QUERY PLAN SELECT id FROM ai_chats
    WHERE user_id = 'user-a' AND learning_language = 'de' ORDER BY updated_at DESC, id DESC`).all();
  assert.match(JSON.stringify(plan), /idx_ai_chats_user_updated/);
  assert.doesNotMatch(JSON.stringify(plan), /TEMP B-TREE/);
});

test("wrong-language detail, cancellation and recovery cannot alter an expired lease", async t => {
  const { repository, sqlite } = createFixture(t);
  const user = "user-a";
  const chat = await repository.createChat(user);
  const input = { clientMessageId: "run", content: "Go.", practiceContext: [] };
  const turn = await repository.beginTurn(user, chat.id, input);
  sqlite.prepare("UPDATE ai_chat_assistant_attempts SET lease_expires_at = '2026-08-29T11:00:00.002Z' WHERE id = ?")
    .run(turn.attempt.id);
  await withLearningLanguage("de", async () => {
    assert.equal(await repository.getChat(user, chat.id), null);
    await assert.rejects(repository.cancelTurn(user, chat.id, input.clientMessageId), hasCode("not_found"));
  });
  assert.equal(sqlite.prepare("SELECT status FROM ai_chat_assistant_attempts WHERE id = ?").get(turn.attempt.id).status, "pending");
  assert.equal((await repository.getChat(user, chat.id)).messages.at(-1).status, "failed");
});

test("German tutor uses valid German activities, separate feedback and no synthetic voice", () => {
  const input = {
    targets: [], history: [], currentUserMessage: "English stays in user data",
    audio: { voice: "af_heart", speed: 1 }, preferredName: "English",
  };
  withLearningLanguage("de", () => {
    const { system, messages } = buildAiChatPrompt(input);
    assert.match(system, /German vocabulary practice partner/);
    assert.match(system, /in any language other than German, replace about 10%/);
    assert.doesNotMatch(system, /configured explanation language|with English words/);
    assert.match(system, /"English"/);
    assert.equal(messages.at(-1).content, input.currentUserMessage);
    assert.match(system, /shared catalog/);
    assert.doesNotMatch(system, /English-learning|voice IDs|af_heart|connected speech mechanism|I always ___/i);
    const blocks = [...system.matchAll(/```unmumble-v1\n([^\n]+)\n```/g)];
    assert.equal(blocks.length, 7);
    for (const [, json] of blocks) assert.ok(parseActivity(json), json);
    const feedback = buildAiChatPrompt({ ...input, exerciseFeedback: true });
    assert.match(feedback.system, /submitted German exercise/);
    assert.doesNotMatch(feedback.system, /English exercise|English-learning|af_heart/);
  });
});

test("queued tools use the course that created them even after the response starts", async () => {
  const tools = withLearningLanguage("de", () => createAiChatTools([{
    name: "list_phrases", description: "List", inputSchema: z.strictObject({}), annotations: { readOnlyHint: true },
    run: () => ({ ok: true, data: { course: learningLanguage() } }),
  }], { execute: input => input.run() }));
  assert.equal(learningLanguage(), "en");
  assert.deepEqual(await tools.list_phrases.execute({}, { toolCallId: "later" }), { ok: true, course: "de" });
});

test("German dictation loads only the requested model packs and reuses shared ones", () => {
  const plan = speechPlan("ru", "auto", "de");
  assert.equal(plan.target, "de");
  assert.deepEqual(plan.models.map(model => model.name), ["en-ru-uk", "fr-de"]);
  assert.deepEqual(speechPlan("fr", "auto", "de").models.map(model => model.name), ["fr-de"]);
  assert.equal(speechPlan("de", "auto", "de").mode, "native");
  assert.equal(speechPlan("ru", "native", "de").models.length, 1);
});

test("the native streaming path carries a validated course in the body and omits German speech", () => {
  const messages = [{ id: "c", role: "user", parts: [{ type: "text", text: "Hallo" }] }];
  const { body } = prepareAiChatMessageRequest({ messages }, undefined, true, "de");
  assert.deepEqual(body, { clientMessageId: "c", content: "Hallo", study: "de" });
  assert.deepEqual(readGenerateMessagePayload(body), { ok: true, value: body });
  for (const study of ["es", "", ["de"], true, null]) {
    assert.equal(readGenerateMessagePayload({ ...body, study }).ok, false);
  }
});

test("tool replays in a different course cannot read or finish an invocation", async t => {
  const { trace, context } = createTraceRepositoryFixture(t);
  const input = { providerToolCallId: "once", toolName: "list_phrases", args: {} };
  const { call } = await trace.beginCall(context, input);
  await withLearningLanguage("de", async () => {
    assert.equal(await trace.readCall(context.attemptId, "once"), null);
    await assert.rejects(trace.beginCall(context, input), hasCode("stale_attempt"));
    assert.deepEqual(await trace.finishCall(context, call.id, "succeeded", { ok: true }),
      { ok: false, error: "stale_attempt" });
  });
  assert.equal((await trace.readCall(context.attemptId, "once")).status, "received");
});

test("German openings present recent entries without a model call", () => {
  withLearningLanguage("de", () => {
    assert.match(buildVocabularyOpeningMessage([], de), /Wortliste/);
    assert.equal(buildVocabularyOpeningMessage([], undefined, "hr"), "Koje riječi želiš vježbati?");
    const message = buildVocabularyOpeningMessage([
      { text: "der Apfel", meanings: [{ translation: "apple" }], meaningCount: 1 },
      { text: "das Buch", meanings: [], meaningCount: 0 },
    ], de);
    assert.match(message, /der Apfel — apple/);
    assert.match(message, /das Buch — Noch keine Übersetzung gespeichert/);
  });
});
