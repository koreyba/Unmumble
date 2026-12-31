import { env } from "cloudflare:workers";
import { applyD1Migrations, type D1Migration } from "cloudflare:test";
import { expect, it } from "vitest";
import { reviewCountQuery } from "@/lib/vocabulary/review-queries";
import { boardFromSnapshot } from "@/lib/vocabulary/review-snapshot";
import { getReviewBoard, getReviewSnapshot, recordPracticeReviews } from "@/lib/vocabulary/spaced-repetition";

it("reloads the learner's queue once, without traversing review history or other accounts", async () => {
  const db = env.DB;
  await applyD1Migrations(db, (env as Env & { TEST_MIGRATIONS: D1Migration[] }).TEST_MIGRATIONS);
  await db.batch([
    db.prepare(`INSERT INTO users (id,email,display_name,created_at,updated_at)
      VALUES ('queue','q@example.org','Q','now','now'),('elsewhere','e@example.org','E','now','now')`),
    db.prepare(`INSERT INTO phrase_progress (user_id,phrase_id,status,created_at,updated_at)
      SELECT 'elsewhere',id,'learning_now','now','now' FROM phrases WHERE source_type='preset'`),
    db.prepare(`INSERT INTO phrase_progress (user_id,phrase_id,status,created_at,updated_at) VALUES
      ('queue','a01','learning_now','now','2026-01-02T00:00:00Z'),
      ('queue','a02','learning_now','now','2026-01-02T00:00:00Z'),
      ('queue','a03','learning_now','now','2026-01-01T22:30:00-03:00'),
      ('queue','a04','learning_now','now','2026-01-01T00:00:00Z')`),
  ]);
  const now = new Date("2026-01-02T04:30:00Z");
  const rated = await recordPracticeReviews(db, "queue", [{ phraseId: "a04", rating: "good" }], now);
  expect(rated.recorded).toBe(1);

  const plans = new Map<D1PreparedStatement, D1PreparedStatement>();
  const calls: number[] = [];
  const details: string[] = [];
  const observed = {
    prepare(sql: string) {
      const statement = db.prepare(sql);
      const bind = statement.bind.bind(statement);
      statement.bind = (...values) => {
        const bound = bind(...values);
        plans.set(bound, db.prepare("EXPLAIN QUERY PLAN " + sql).bind(...values));
        return bound;
      };
      return statement;
    },
    async batch(statements: D1PreparedStatement[]) {
      calls.push(statements.length);
      const result = await db.batch(statements);
      expect(result.reduce((sum, item) => sum + item.meta.rows_written, 0)).toBe(0);
      expect(result.reduce((sum, item) => sum + item.meta.rows_read, 0)).toBeLessThanOrEqual(15);
      for (const statement of statements) {
        const plan = await plans.get(statement)!.all<{ detail: string }>();
        details.push(...plan.results.map(row => row.detail));
      }
      return result;
    },
  } as D1Database;

  const original = await getReviewBoard(observed, "queue", now);
  const snapshot = await getReviewSnapshot(observed, "queue", now, "UTC");
  const board = boardFromSnapshot(snapshot);
  expect(board).toEqual(original);
  expect(board.unpracticed.map(item => item.phraseId)).toEqual(["a03", "a01", "a02"]);
  expect(board.upcoming.map(item => item.phraseId)).toEqual(["a04"]);
  expect(calls).toEqual([2, 2]);
  expect(details.filter(step => step.startsWith("SEARCH progress "))).toHaveLength(2);
  expect(details.join("\n")).not.toMatch(/SCAN |phrase_practice_events/u);

  // The inactive Review tab needs one indexed scalar, even with another large account.
  const count = reviewCountQuery(observed, "queue", snapshot.today);
  const plan = await plans.get(count)!.all<{ detail: string }>();
  const steps = plan.results.map(row => row.detail).join("\n");
  expect(steps).toContain("idx_phrase_practice_state_user_due");
  expect(steps).not.toMatch(/SCAN |phrase_practice_events|phrase_meanings/u);
  const result = await count.all<{ n: number }>();
  expect(result.results).toEqual([{ n: board.dueToday.length }]);
  expect(result.meta.rows_written).toBe(0);
  expect(result.meta.rows_read).toBeLessThanOrEqual(4);

  const due = await recordPracticeReviews(db, "queue", [
    { phraseId: "a01", rating: "good" }, { phraseId: "a02", rating: "again" },
  ], new Date("2025-12-30T12:00:00Z"));
  expect(due.recorded).toBe(2);
  await db.prepare("UPDATE phrase_progress SET status = 'learnt' WHERE user_id = 'queue' AND phrase_id = 'a02'").run();
  const active = await reviewCountQuery(db, "queue", snapshot.today).all<{ n: number }>();
  expect(active.results).toEqual([{ n: 1 }]);
  expect(active.meta.rows_read).toBeLessThanOrEqual(12);
  expect(active.meta.rows_written).toBe(0);
});
