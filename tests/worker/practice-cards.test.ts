/// <reference types="@cloudflare/vitest-plugin/types" />
import { applyD1Migrations, type D1Migration } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { beforeAll, expect, it } from "vitest";
import { readPracticeCards, savePracticeCards, lookupPracticeCard } from "../../lib/vocabulary/practice-cards";
import { editPracticePhrase, readPracticePhrase } from "../../lib/vocabulary/edit-practice-phrase";

const db = env.DB;
beforeAll(async () => {
  await applyD1Migrations(db, (env as Env & { TEST_MIGRATIONS: D1Migration[] }).TEST_MIGRATIONS);
  await db.prepare("INSERT INTO users (id, created_at, updated_at) VALUES ('a',0,0),('b',0,0)").run();
});

it("matches complete alternatives and never overwrites a previous example or progress", async () => {
  const text = "run this test";
  const first = { text, translation: "управлять, руководить", context: "Original" };
  const [original] = await savePracticeCards(db, "a", [{ ...first, category: "learned" }]);
  expect(original.created).toBe(true);
  for (const translation of ["руководить, управлять", "УПРАВЛЯТЬ"]) {
    expect(await lookupPracticeCard(db, "a", text, translation)).toBe("saved");
    const [saved] = await savePracticeCards(db, "a", [{ text: text.toUpperCase(), translation, context: "New" }]);
    expect(saved).toMatchObject({ phraseId: original.phraseId, created: false, context: "Original", translation: first.translation });
  }
  expect(await lookupPracticeCard(db, "b", text, first.translation)).toBe("none");
  expect(await lookupPracticeCard(db, "a", text, "управлять, заведовать")).toBe("partial");
  expect(await lookupPracticeCard(db, "a", text, "запускать")).toBe("none");
  const [next] = await savePracticeCards(db, "a", [{ text, translation: "запускать", context: "Run the app." }]);
  expect(next.phraseId).not.toBe(original.phraseId);
  const card = (await readPracticePhrase(db, "a", next.phraseId))!;
  expect(card).toMatchObject({ status: "to_learn", context: "Run the app." });
  expect(await editPracticePhrase(db, "a", card, { text, translation: "руководить, управлять" })).toBeNull();
  expect(await editPracticePhrase(db, "a", card, { text, translation: "включать" })).toBe(next.phraseId);
  expect(await lookupPracticeCard(db, "a", text, "запускать")).toBe("none");
  expect(await readPracticePhrase(db, "a", original.phraseId)).toMatchObject({ status: "learnt", context: "Original" });
  expect((await readPracticeCards(db, "a", [text]))).toHaveLength(2);
});

it("deduplicates concurrent equivalent saves and retains both unrelated translations", async () => {
  const text = "a race for cards";
  const rows = await Promise.all(["a, b", "b, a", "other"].map(translation =>
    savePracticeCards(db, "a", [{ text, translation }])));
  expect(rows[0][0].phraseId).toBe(rows[1][0].phraseId);
  expect(rows[0][0].phraseId).not.toBe(rows[2][0].phraseId);
  expect(rows.flat().filter(row => row.created)).toHaveLength(2);
  expect(await readPracticeCards(db, "a", [text])).toHaveLength(2);
});

it("reactivates a removed matching sibling, keeps the other progress and rejects stale backfill", async () => {
  const text = "previously removed";
  const [a] = await savePracticeCards(db, "a", [{ text, translation: "one", context: "first" }]);
  const [b] = await savePracticeCards(db, "a", [{ text, translation: "two" }]);
  await db.prepare("UPDATE phrase_progress SET status = 'pick' WHERE user_id = 'a' AND phrase_id = ?").bind(a.phraseId).run();
  expect(await lookupPracticeCard(db, "a", text, "one")).toBe("none");
  const [again] = await savePracticeCards(db, "a", [{ text, translation: "one", context: "later" }]);
  expect(again).toMatchObject({ phraseId: a.phraseId, context: "first" });
  await savePracticeCards(db, "a", [{ text, sourceId: b.phraseId, automatic: true, translation: "stale" }]);
  expect(await readPracticeCards(db, "a", [text])).toHaveLength(2);
  expect(await lookupPracticeCard(db, "a", text, "stale")).toBe("none");
});

it("never inherits another translation's catalog context or reveals another person's edit", async () => {
  const text = "test a shared entry";
  await db.prepare(`INSERT INTO phrases (id, text, pattern, source_type, translation, context, created_at, updated_at)
    VALUES ('shared-card', ?, '', 'preset', 'бегать', 'I run daily.', 0, 0)`).bind(text).run();
  const [first] = await savePracticeCards(db, "a", [{ text, translation: "управлять", context: "They run a company." }]);
  expect(first).toMatchObject({ context: "They run a company.", translation: "управлять" });
  expect(await readPracticePhrase(db, "a", first.phraseId)).toMatchObject({ context: first.context, translation: first.translation });
  expect(await readPracticePhrase(db, "b", "shared-card")).toMatchObject({ context: "I run daily.", translation: "бегать" });
});

it("does not backfill a translation now covered by a different card", async () => {
  const text = "delayed backfill";
  const [pending] = await savePracticeCards(db, "a", [{ text, context: "Original example." }]);
  const [other] = await savePracticeCards(db, "a", [{ text: "different spelling", translation: "one, two" }]);
  const sibling = (await readPracticePhrase(db, "a", other.phraseId))!;
  expect(await editPracticePhrase(db, "a", sibling, { text, translation: "one, two" })).toBe(other.phraseId);
  for (const translation of ["one", "two, one"]) {
    const [result] = await savePracticeCards(db, "a", [{ text, translation, automatic: true, sourceId: pending.phraseId }]);
    expect(result).toMatchObject({ phraseId: pending.phraseId, translation: "", context: "Original example." });
  }
  expect(await readPracticePhrase(db, "a", pending.phraseId)).toMatchObject({ translation: "", context: "Original example." });
});
