import assert from "node:assert/strict";
import test from "node:test";
import { GERMAN_CARDS } from "../lib/catalog/german.ts";
import { withLearningLanguage } from "../lib/learning-context.ts";
import { executeStateChange } from "../lib/vocabulary/change-state.ts";
import { createVocabularyMutationPlanner } from "../lib/vocabulary/mutations.ts";
import { readPhraseDetail as readToolCard } from "../lib/vocabulary/phrase-detail.ts";
import { readPhraseDetail, readPhraseList } from "../lib/vocabulary/phrase-list-query.ts";
import { readPracticeCards, savePracticeCards } from "../lib/vocabulary/practice-cards.ts";
import { reorderPracticeCards } from "../lib/vocabulary/practice-order.ts";
import {
  deletePracticeEvent, getReviewBoard, getReviewCandidates, getReviewCount,
  getUpcomingReviews, listPracticeHistory, recordPracticeReviews,
} from "../lib/vocabulary/spaced-repetition.ts";
import { createFixture, hasCode } from "./helpers/learner-repositories.mjs";

const user = "user-a";
const german = run => withLearningLanguage("de", run);
const input = { text: "Bank", translation: "банк", category: "learning" };

test("parallel English and German saves of an identical card stay independent, including review history", async t => {
  const { database: db } = createFixture(t);
  const save = async () => (await savePracticeCards(db, user, [input]))[0];
  const [en, de] = await Promise.all([save(), german(save)]);
  assert.notEqual(en.phraseId, de.phraseId);
  assert.deepEqual(await german(save), { ...de, created: false });

  const day = new Date("2026-11-18T12:00Z");
  const next = new Date("2026-11-19T12:00Z");
  const rate = phraseId => recordPracticeReviews(db, user, [{ phraseId, rating: "good" }], day);
  const event = (await rate(en.phraseId)).results[0].eventId;
  await german(async () => {
    assert.equal((await rate(en.phraseId)).failed, 1);
    assert.equal((await listPracticeHistory(db, user, en.phraseId)).ok, false);
    assert.equal(await deletePracticeEvent(db, user, en.phraseId, event, next), null);
    assert.deepEqual((await getReviewBoard(db, user, next)).unpracticed.map(c => c.phraseId), [de.phraseId]);
    assert.deepEqual((await getReviewCandidates(db, user, { now: next })).candidates.map(c => c.phraseId), [de.phraseId]);
    assert.equal((await getReviewCount(db, user, next, "UTC")).dueCount, 0);
    assert.equal((await rate(de.phraseId)).recorded, 1);
    assert.equal((await getReviewCount(db, user, next, "UTC")).dueCount, 1);
    assert.deepEqual((await getUpcomingReviews(db, user, { now: day })).cards.map(c => c.phraseId), [de.phraseId]);
  });
  assert.deepEqual((await getReviewBoard(db, user, next)).dueToday.map(c => c.phraseId), [en.phraseId]);
  assert.equal((await listPracticeHistory(db, user, en.phraseId)).entries[0].eventId, event);
});

test("German queries skip English presets and use indexed list and trainer lookups without a profile read", async t => {
  const { database: db, vocabulary, sqlite } = createFixture(t);
  await german(async () => {
    const library = await readPhraseList(db, user);
    assert.deepEqual(library.map(row => row.text), GERMAN_CARDS.map(row => row.text));
    assert.ok(library.every(row => row.status === "pick"));
    const { entry } = await vocabulary.addEntry(user, { text: "run", translation: "Lauf" });
    assert.equal(entry.sourceType, "custom");
    const [{ phraseId }] = await savePracticeCards(db, user, [{ text: "Gru\u0308ße", translation: "привет" }]);
    db.metrics.reset();
    assert.equal((await readToolCard(db, user, { phraseId })).analysis, null);
    assert.equal((await vocabulary.searchPage(user, { query: "grü", practice: true })).entries[0].phraseId, phraseId);
    assert.doesNotMatch(db.metrics.statements.join(" "), /phrase_mechanisms/);
    assert.equal((await vocabulary.getStats(user)).total, 2);
    assert.equal((await vocabulary.listPage(user, {})).entries.length, 2);
    assert.equal((await vocabulary.searchPage(user, { query: "run" })).entries[0].phraseId, entry.phraseId);
    assert.equal(await vocabulary.getEntry(user, "phrase-shared"), null);
    assert.equal(await vocabulary.listMeanings(user, "phrase-shared"), null);
    await assert.rejects(vocabulary.addMeaning(user, {
      phraseId: "phrase-shared", translation: "extra",
    }), hasCode("not_found"));

    db.metrics.reset();
    const list = await readPhraseList(db, user);
    const card = await readPhraseDetail(db, user, { text: "GRÜẞE" });
    assert.equal(list.length, GERMAN_CARDS.length + 2);
    assert.ok(list.every(row => row.source_type === "custom" || row.id.startsWith("de-")));
    assert.equal(card.rows[0].id, phraseId);
    assert.equal(db.metrics.statementCount, 2);
    const plans = db.metrics.statements.map(sql =>
      sqlite.prepare("EXPLAIN QUERY PLAN " + sql).all().map(row => row.detail).join("\n"));
    assert.match(plans[0], /SEARCH p USING INDEX idx_phrases_owner_updated .*learning_language=/);
    assert.match(plans[1], /SEARCH p USING INDEX idx_phrases_custom_card .*learning_language=.*text_key=/);
  });
  assert.equal((await vocabulary.getStats(user)).total, 1);
});

test("batch lookup uses separate preset and owner indexes, even for one English key", async t => {
  const { database: db, sqlite } = createFixture(t);
  const preset = sqlite.prepare("PRAGMA index_list('phrases')").all().find(row => row.name === "idx_phrases_text_nocase");
  assert.equal(preset.partial, 1);
  db.metrics.reset();
  const matches = await readPracticeCards(db, user, ["run", "RUN"]);
  assert.equal(matches.length, 1);
  assert.equal(db.metrics.statementCount, 1);
  const plan = sqlite.prepare("EXPLAIN QUERY PLAN " + db.metrics.statements[0]).all().map(row => row.detail).join("\n");
  assert.match(plan, /SEARCH p USING INDEX idx_phrases_text_nocase .*text_key=/);
  assert.match(plan, /SEARCH p USING INDEX idx_phrases_custom_card .*learning_language=.*text_key=/);
});

test("German folds umlauts and capital sharp s without merging ss or changing existing English keys", async t => {
  const { database: db, vocabulary, sqlite } = createFixture(t);
  const keys = sqlite.prepare("PRAGMA index_info('idx_phrases_custom_card')").all().map(row => row.name);
  assert.deepEqual(keys, ["owner_id", "learning_language", "text_key", "card_key"]);
  const columns = sqlite.prepare("PRAGMA table_xinfo('phrases')").all();
  assert.equal(columns.find(row => row.name === "text_key").hidden, 2); // virtual, no duplicate text storage

  const save = async text => (await savePracticeCards(db, user, [{ ...input, text }]))[0];
  const upper = await save("Öl");
  assert.notEqual((await save("öl")).phraseId, upper.phraseId);
  await german(async () => {
    const oil = await save("O\u0308l");
    assert.notEqual(oil.phraseId, upper.phraseId);
    assert.deepEqual(await save("öl"), { ...oil, created: false });
    const first = await vocabulary.addEntry(user, { text: "Äußerung" });
    const same = await vocabulary.addEntry(user, { text: "äuẞerung" });
    assert.equal(same.entry.phraseId, first.entry.phraseId);
    assert.equal(same.entry.text, "Äußerung");
    assert.notEqual((await save("Äusserung")).phraseId, first.entry.phraseId);
    for (const query of ["ÄUẞERUNG", "äuß"]) {
      const result = await vocabulary.searchPage(user, { query });
      assert.deepEqual(result.entries.map(card => card.phraseId), [first.entry.phraseId]);
    }
  });
});

test("a stale card ID from the other language rejects a whole reorder or removal", async t => {
  const { database: db, sqlite } = createFixture(t);
  const [en] = await savePracticeCards(db, user, [input]);
  const [de] = await german(() => savePracticeCards(db, user, [input]));
  const ids = [en.phraseId, de.phraseId];
  const changedAt = "2026-09-10T00:00:00.000Z";
  const snapshot = () => sqlite.prepare("SELECT * FROM phrase_progress ORDER BY user_id, phrase_id").all();
  const before = snapshot();
  await german(async () => {
    assert.equal(await reorderPracticeCards(db, user,
      ids.map(id => ({ id, status: "learning_now", updated_at: changedAt }))), false);
    const plan = await createVocabularyMutationPlanner(db).planChangeState(user, {
      destination: "removed",
      entries: ids.map(phraseId => ({
        phraseId, text: input.text, sourceType: "custom", expectedStoredStatus: "learning_now",
      })),
    });
    assert.equal(await executeStateChange(db, plan), false);
  });
  assert.deepEqual(snapshot(), before);
});
