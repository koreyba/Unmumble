import { env } from "cloudflare:workers";
import { applyD1Migrations, type D1Migration } from "cloudflare:test";
import { expect, it } from "vitest";
import { recordPracticeReviews, getPracticeSummary } from "@/lib/vocabulary/spaced-repetition";

it("loads twenty initial states together and still commits each review separately in order", async () => {
  const db = env.DB;
  await applyD1Migrations(db, (env as Env & { TEST_MIGRATIONS: D1Migration[] }).TEST_MIGRATIONS);
  const user = "batch-learner";
  const { results } = await db.prepare("SELECT id FROM phrases WHERE source_type='preset' AND learning_language='en' ORDER BY id LIMIT 20")
    .all<{ id: string }>();
  const entries = results.map(row => ({ phraseId: row.id, rating: "good" as const }));
  expect(entries).toHaveLength(20);
  await db.batch([
    db.prepare("INSERT INTO users (id,created_at,updated_at) VALUES (?,'now','now')").bind(user),
    ...entries.map(entry =>
      db.prepare("INSERT INTO phrase_progress (user_id,phrase_id,status,created_at,updated_at) VALUES (?,?,'learning_now','now','now')")
        .bind(user, entry.phraseId)),
  ]);
  let reads = 0;
  let writes = 0;
  const observed = {
    prepare: (sql: string) => db.prepare(sql),
    async batch(statements: D1PreparedStatement[]) {
      const result = await db.batch(statements);
      if (result.some(row => row.meta.rows_written)) writes++;
      else reads++;
      return result;
    },
  } as D1Database;

  const start = new Date("2026-01-02T13:00:00Z");
  const saved = await recordPracticeReviews(observed, user, entries, start);
  expect(saved).toMatchObject({ recorded: 20, updated: 0, failed: 0 });
  expect(saved.results.map(row => row.phraseId)).toEqual(entries.map(row => row.phraseId));
  expect(writes).toBe(20);
  expect(reads).toBe(1);

  const repeated = entries[0].phraseId;
  const next = new Date("2026-01-03T14:00:00Z");
  const mixed = await recordPracticeReviews(db, user, [
    { phraseId: repeated, rating: "again", errorContext: "keep this" },
    { phraseId: "absent", rating: "good" },
    { phraseId: repeated, rating: "hard" },
    { ...entries[1], errorContext: "invalid" },
  ], next);
  expect(mixed).toMatchObject({ recorded: 1, updated: 1, failed: 2 });
  expect(mixed.results.map(row => [row.index, row.ok])).toEqual([[0, true], [1, false], [2, true], [3, false]]);
  expect(mixed.results[2].eventId).toBe(mixed.results[0].eventId);
  expect(await getPracticeSummary(db, user, repeated, next)).toMatchObject({
    practiceCount: 2, lastErrorContext: "keep this", lastRating: "hard",
  });

  // A concurrent rating after prefetch must win the initial append race.
  let competed = false;
  const race = {
    ...observed,
    async batch(statements: D1PreparedStatement[]) {
      const result = await db.batch(statements);
      if (!competed) {
        competed = true;
        await recordPracticeReviews(db, user, [{ ...entries[3], rating: "again" }], next);
      }
      return result;
    },
  } as D1Database;
  const revised = await recordPracticeReviews(race, user, entries.slice(2, 4), next);
  expect(competed).toBe(true);
  expect(revised).toMatchObject({ recorded: 1, updated: 1, failed: 0 });
  expect(await getPracticeSummary(db, user, entries[3].phraseId, next)).toMatchObject({
    practiceCount: 2, lastRating: "good",
  });
});
