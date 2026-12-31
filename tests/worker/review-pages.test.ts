import { env } from "cloudflare:workers";
import { applyD1Migrations, type D1Migration } from "cloudflare:test";
import { expect, it } from "vitest";
import { getReviewCandidates, getUpcomingReviews, recordPracticeReviews } from "@/lib/vocabulary/spaced-repetition";

it("pages through equal instants without reading all card details or losing the day totals", async () => {
  const db = env.DB;
  await applyD1Migrations(db, (env as Env & { TEST_MIGRATIONS: D1Migration[] }).TEST_MIGRATIONS);
  const now = new Date("2026-10-25T09:00:00Z");
  const owner = "pages";
  const ids = Array.from({ length: 60 }, (_, i) => "sample" + i);
  await db.prepare("INSERT INTO users (id,email,display_name,created_at,updated_at) VALUES (?, 'p@example.org','P','x','x')")
    .bind(owner).run();
  await db.batch([
    db.prepare(`INSERT INTO phrases (id,text,pattern,translation,source_type,created_at,updated_at)
      SELECT value, value, value, 'original', 'preset', 'x','x' FROM json_each(?)`).bind(JSON.stringify(ids)),
    db.prepare(`INSERT INTO phrase_progress (user_id,phrase_id,status,created_at,updated_at)
      SELECT ?, value, 'learning_now','x','x' FROM json_each(?)`).bind(owner, JSON.stringify(ids)),
  ]);
  for (let i = 0; i < ids.length; i += 20) {
    const saved = await recordPracticeReviews(db, owner,
      ids.slice(i, i + 20).map(phraseId => ({ phraseId, rating: "good" })), now);
    expect(saved.recorded).toBe(20);
  }
  await db.prepare("UPDATE phrase_progress SET practice_meaning_id='' WHERE phrase_id='sample0'").run();
  const batches: number[][] = [];
  const observed = {
    prepare: db.prepare.bind(db),
    async batch(statements: D1PreparedStatement[]) {
      const result = await db.batch(statements);
      batches.push(result.map(item => item.results.length));
      expect(result.every(item => item.meta.rows_written === 0)).toBe(true);
      return result;
    },
  } as D1Database;

  const options = { now, timeZone: "Europe/Zagreb", limit: 17 };
  const page = await getUpcomingReviews(observed, owner, options);
  expect(page.cards[0].translation).toBe("");
  expect(page.days).toEqual([{ day: 1, date: "2026-10-26", total: 60, learning: 60, learned: 0 }]);
  const cards = [...page.cards];
  let cursor = page.nextCursor;
  while (cursor && cards.length <= ids.length) {
    const next = await getUpcomingReviews(observed, owner, { ...options, cursor });
    expect(next.days).toEqual(page.days);
    cards.push(...next.cards);
    cursor = next.nextCursor;
  }
  expect(cards.map(item => item.phraseId)).toEqual([...ids].sort());
  expect(cursor).toBeNull();
  expect(batches).toHaveLength(4);
  expect(batches.flat().every(size => size <= options.limit + 1)).toBe(true);

  // UTF-16 sorts a surrogate pair before U+E000 while SQLite's UTF-8 order is the reverse.
  const wide = ["😀", "\ue000"];
  for (const id of wide) {
    await db.batch([
      db.prepare(`INSERT INTO phrases (id,text,pattern,translation,source_type,created_at,updated_at)
        VALUES (?,?,?,'wide','preset','x','x')`).bind(id, id, id),
      db.prepare("INSERT INTO phrase_progress (user_id,phrase_id,status,created_at,updated_at) VALUES (?,?,'learnt','x','x')")
        .bind(owner, id),
    ]);
  }
  await recordPracticeReviews(db, owner, wide.map(phraseId => ({ phraseId, rating: "good" })), now);
  const learned = { ...options, category: "learned" as const, limit: 1 };
  const first = await getUpcomingReviews(db, owner, learned);
  expect(first.cards.map(item => item.phraseId)).toEqual([wide[0]]);
  const last = await getUpcomingReviews(db, owner, { ...learned, cursor: first.nextCursor! });
  expect(last.cards.map(item => item.phraseId)).toEqual([wide[1]]);
  expect(last.hasMore).toBe(false);
});

it("ranks a late Day-1 miss before limiting candidates, counting all categories", async () => {
  const db = env.DB;
  await applyD1Migrations(db, (env as Env & { TEST_MIGRATIONS: D1Migration[] }).TEST_MIGRATIONS);
  const learner = "priority";
  await db.batch([
    db.prepare("INSERT INTO users (id,email,display_name,created_at,updated_at) VALUES (?, 'r@example.org','R','x','x')").bind(learner),
    db.prepare(`INSERT INTO phrase_progress (user_id,phrase_id,status,created_at,updated_at)
      VALUES (?, 'a01','learning_now','x','x'),(?, 'a02','learning_now','x','x'),(?, 'a03','learnt','x','x')`)
      .bind(learner, learner, learner),
  ]);
  const log = (phraseId: string, hour: number, rating: "good" | "again") => recordPracticeReviews(db, learner,
    [{ phraseId, rating }], new Date(Date.UTC(2026, 9, 23, hour)));
  await log("a01", 1, "good");
  await log("a03", 2, "again");
  await log("a02", 3, "again");
  const now = new Date("2026-10-25T09:00:00Z");
  const result = await getReviewCandidates(db, learner, { now, limit: 1, includeLearned: true });
  expect(result.counts).toEqual({ dueLearning: 2, dueLearned: 1, newLearning: 0 });
  expect(result.candidates.map(item => item.phraseId)).toEqual(["a02"]);
});
