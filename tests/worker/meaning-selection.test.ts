/// <reference types="@cloudflare/vitest-plugin/types" />
import { applyD1Migrations, type D1Migration } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { beforeAll, beforeEach, expect, it } from "vitest";
import { editPracticePhrase, readPracticePhrase } from "../../lib/vocabulary/edit-practice-phrase";
import { readPhraseDetail } from "../../lib/vocabulary/phrase-detail";
import { changePracticeMeaning, type MeaningAction } from "../../lib/vocabulary/meaning-selection";
import { savePracticeCards } from "../../lib/vocabulary/practice-cards";

const db = env.DB;
const now = "2026-01-02T03:04:05.000Z";
const detail = async (phraseId = "shared", user = "a") => (await readPhraseDetail(db, user, { phraseId }))!;
const change = (action: MeaningAction, phraseId = "shared", user = "a") => changePracticeMeaning(db, user, phraseId, action);

beforeAll(async () => {
  await applyD1Migrations(db, (env as Env & { TEST_MIGRATIONS: D1Migration[] }).TEST_MIGRATIONS);
  await db.prepare("INSERT INTO users (id, created_at, updated_at) VALUES ('a', 0, 0), ('b', 0, 0)").run();
});
beforeEach(async () => {
  await db.batch([
    db.prepare("DELETE FROM phrases WHERE id IN ('shared', 'own')"),
    db.prepare(`
      INSERT INTO phrases (id, text, pattern, source_type, owner_id, translation, context, created_at, updated_at)
      VALUES ('shared', 'Shared sample', '', 'preset', NULL, 'original', 'shared context', 0, 0),
             ('own', 'Owned sample', '', 'custom', 'a', 'original', 'my context', 0, 0)
    `),
    db.prepare(`
      INSERT INTO phrase_progress (user_id, phrase_id, status, created_at, updated_at)
      VALUES ('a','shared','learning_now',0,?), ('b','shared','learnt',0,?), ('a','own','to_learn',0,?)
    `).bind(now, now, now),
    db.prepare(`
      INSERT INTO phrase_meanings (id, user_id, phrase_id, translation, normalized_translation, context, created_at, updated_at)
      VALUES ('first','a','shared','first','first','first example',0,0),
             ('second','a','shared','second','second','second example',0,0),
             ('other','b','shared','second','second','second example',0,0),
             ('personal','a','own','personal','personal','personal example',0,0)
    `),
  ]);
});

it("selects, hides, restores and pins the shared translation without moving the card or editing the catalog", async () => {
  const initial = await detail();
  const [, , second] = initial.meanings;
  const select = { action: "select", meaningId: second.id, version: second.version } as const;
  expect(await change(select)).toBe(true);
  expect(await readPracticePhrase(db, "a", "shared")).toMatchObject({ translation: "second", context: "second example" });
  expect(await change(select)).toBe(false);
  const selected = await detail();
  expect(selected.activeMeaningId).toBe("second");
  expect(await change({ action: "hide", version: selected.activeVersion })).toBe(true);
  const hidden = await detail();
  expect(hidden).toMatchObject({ translation: "", activeMeaningId: null, meaningCount: 3 });
  expect(hidden.meanings.map(item => item.translation)).toEqual(["original", "first", "second"]);
  const shared = hidden.meanings[0];
  expect(await change({ action: "select", meaningId: shared.id, version: shared.version })).toBe(true);
  const restored = await detail();
  expect(restored).toMatchObject({ activeMeaningId: "legacy", translation: "original", context: "shared context" });
  expect(await change({ action: "delete", meaningId: shared.id, version: restored.meanings[0].version })).toBe(false);
  expect(await detail("shared", "b")).toMatchObject({ activeMeaningId: "other", meaningCount: 2 });
  expect(await db.prepare("SELECT status, updated_at FROM phrase_progress WHERE user_id='a' AND phrase_id='shared'").first())
    .toEqual({ status: "learning_now", updated_at: now });
});

it("deletes only the targeted meaning and keeps an active deletion blank across re-reads", async () => {
  const second = (await detail()).meanings[2];
  const remove = { action: "delete", meaningId: second.id, version: second.version } as const;
  expect(await change(remove)).toBe(true);
  expect(await change(remove)).toBe(false);
  const left = await detail();
  expect(left).toMatchObject({ activeMeaningId: "first", meaningCount: 2 });
  expect(await change({ action: "delete", meaningId: "first", version: left.meanings[1].version })).toBe(true);
  expect(await detail()).toMatchObject({ activeMeaningId: null, translation: "", meaningCount: 1 });
  expect(await readPracticePhrase(db, "a", "shared")).toMatchObject({ practice_meaning_id: "", translation: "" });
  expect((await detail("shared", "b")).activeMeaningId).toBe("other");
});

it("respects an explicit personal selection on a custom phrase with an older translation, even on a Practice edit", async () => {
  const target = (await detail("own")).meanings[1];
  expect(await change({ action: "select", meaningId: target.id, version: target.version }, "own")).toBe(true);
  const selected = (await readPracticePhrase(db, "a", "own"))!;
  expect(selected).toMatchObject({ meaning_id: "personal", translation: "personal", context: "personal example" });
  expect(await editPracticePhrase(db, "a", selected, { text: selected.text, translation: "revised" })).toBe("own");
  const revised = await detail("own");
  expect(revised).toMatchObject({ activeMeaningId: "personal", translation: "revised",
    meanings: [{ id: "legacy:own", translation: "original" }, { id: "personal", translation: "revised" }] });
  expect(await change({ action: "select", meaningId: "legacy:own", version: revised.meanings[0].version }, "own")).toBe(true);
  expect(await detail("own")).toMatchObject({ activeMeaningId: "legacy:own", translation: "original" });
});

it("rejects stale targets, stale active versions, foreign identities and removed cards", async () => {
  const first = await detail();
  const second = first.meanings[2];
  const action = { action: "delete", meaningId: second.id, version: second.version } as const;
  expect(await change(action, "shared", "b")).toBe(false);
  expect(await change(action, "own")).toBe(false);
  expect(await change({ ...action, meaningId: "first" })).toBe(false);
  await db.prepare("UPDATE phrase_meanings SET context = 'updated' WHERE id = 'second'").run();
  expect(await change(action)).toBe(false);
  await db.prepare("UPDATE phrase_meanings SET translation = 'updated' WHERE id = 'first'").run();
  expect(await change({ action: "hide", version: first.activeVersion })).toBe(false);
  const changed = await detail();
  await db.prepare("UPDATE phrase_progress SET status = 'pick' WHERE user_id = 'a' AND phrase_id = 'shared'").run();
  expect(await change({ ...action, version: changed.meanings[2].version })).toBe(false);
  expect(await db.prepare("SELECT COUNT(*) AS n FROM phrase_meanings WHERE user_id='a' AND phrase_id='shared'").first("n")).toBe(2);
});

it("removes a custom legacy translation without deleting the card or falling back to another meaning", async () => {
  const original = (await detail("own")).meanings[0];
  const remove = { action: "delete", meaningId: original.id, version: original.version } as const;
  expect(await change(remove, "own", "b")).toBe(false);
  expect(await change(remove, "own")).toBe(true);
  expect(await detail("own")).toMatchObject({
    category: "to_learn", translation: "", context: "", activeMeaningId: null,
    meaningCount: 1, meanings: [{ id: "personal", context: "personal example" }],
  });
});

it("rejects edits between the version check and the write without deleting the changed meaning", async () => {
  const target = (await detail()).meanings[2];
  const concurrent = {
    prepare: db.prepare.bind(db),
    async batch(statements: D1PreparedStatement[]) {
      await db.prepare("UPDATE phrase_meanings SET context = 'updated while saving' WHERE id = 'second'").run();
      return db.batch(statements);
    },
  } as D1Database;
  expect(await changePracticeMeaning(concurrent, "a", "shared", {
    action: "delete", meaningId: target.id, version: target.version,
  })).toBe(false);
  expect(await detail()).toMatchObject({
    activeMeaningId: "first", meaningCount: 3,
    meanings: [{ id: "legacy" }, { id: "first" }, { id: "second", context: "updated while saving" }],
  });
});

it("rejects a fork if the active context changed between the read and the batch", async () => {
  const snapshot = (await readPracticePhrase(db, "a", "shared"))!;
  await db.prepare("UPDATE phrase_meanings SET context = 'new context' WHERE id = 'first'").run();
  expect(await editPracticePhrase(db, "a", snapshot, { text: "Stale copy", translation: "stale edit" })).toBeNull();
  expect(await db.prepare("SELECT COUNT(*) AS n FROM phrases WHERE text = 'Stale copy'").first("n")).toBe(0);
  expect(await detail()).toMatchObject({ translation: "first", context: "new context", meaningCount: 3 });
});

it("edits a legacy context with the text and keeps other meanings intact", async () => {
  const snapshot = (await readPracticePhrase(db, "a", "own"))!;
  const edit = { text: "My wording", translation: "updated", context: "a different example" };
  expect(await editPracticePhrase(db, "a", snapshot, edit)).toBe("own");
  expect(await detail("own")).toMatchObject({
    ...edit, meaningCount: 2, meanings: [
      { translation: "updated", context: edit.context },
      { translation: "personal", context: "personal example" },
    ],
  });
});

it("rejects a combined edit that duplicates a different translation on the card", async () => {
  const personal = (await detail("own")).meanings[1];
  await change({ action: "select", meaningId: personal.id, version: personal.version }, "own");
  const snapshot = (await readPracticePhrase(db, "a", "own"))!;
  expect(snapshot.translation).toBe("personal");
  expect(await editPracticePhrase(db, "a", snapshot, { text: "New name", translation: "ORIGINAL" })).toBeNull();
  expect(await detail("own")).toMatchObject({ text: "Owned sample", translation: "personal", meaningCount: 2 });
});

it.each(["hide", "delete"] as const)("releases a card's translation key after %s", async action => {
  const text = "independent " + action;
  const [first] = await savePracticeCards(db, "a", [{ text, translation: "run, manage", context: "first" }]);
  const initial = await detail(first.phraseId);
  const [meaning] = initial.meanings;
  expect(await change(action === "hide" ? { action, version: initial.activeVersion }
    : { action, version: meaning.version, meaningId: meaning.id }, first.phraseId)).toBe(true);
  const [second] = await savePracticeCards(db, "a", [{ text, translation: "MANAGE, run", context: "second" }]);
  expect(second).toMatchObject({ created: true, context: "second" });
  expect(second.phraseId).not.toBe(first.phraseId);
  const hidden = await detail(first.phraseId);
  expect(hidden.translation).toBe("");
  if (action === "hide") {
    const restore = { action: "select", version: hidden.meanings[0].version, meaningId: meaning.id } as const;
    expect(await change(restore, first.phraseId)).toBe(false);
    await db.prepare("DELETE FROM phrases WHERE id = ?").bind(second.phraseId).run();
    expect(await change(restore, first.phraseId)).toBe(true);
    expect(await detail(first.phraseId)).toMatchObject({ translation: "run, manage", context: "first" });
  }
});

it("blocks a conflicting restoration when another card appears between the read and write", async () => {
  const target = (await detail()).meanings[1];
  const concurrent = {
    prepare: db.prepare.bind(db),
    async batch(statements: D1PreparedStatement[]) {
      await savePracticeCards(db, "a", [{ text: "Shared sample", translation: "first" }]);
      return db.batch(statements);
    },
  } as D1Database;
  expect(await change({ action: "hide", version: (await detail()).activeVersion })).toBe(true);
  const hidden = await detail();
  expect(await changePracticeMeaning(concurrent, "a", "shared", {
    action: "select", meaningId: target.id, version: hidden.meanings[1].version,
  })).toBe(false);
  expect((await detail()).translation).toBe("");
});
