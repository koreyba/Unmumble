import { expect, it } from "vitest";
import { getReviewCandidates, recordPracticeReviews } from "@/lib/vocabulary/spaced-repetition";
import { db } from "./fixtures";
import { observeDb } from "./observe-db";

it("uses the due index for the actual review candidates query", async () => {
  await recordPracticeReviews(db, "alice", [
    { phraseId: "c-race", rating: "good" },
  ], new Date("2026-12-05T10:00:00.000Z"));

  // Explain the same SQL and bound values as the executed statement, including joins and date guards.
  const plans = new Map<D1PreparedStatement, D1PreparedStatement>();
  const details: string[] = [];
  const observed = observeDb({
    prepare(sql) {
      const statement = db.prepare(sql);
      if (!/next_review_at\s*</i.test(sql)) return statement;
      const bind = statement.bind.bind(statement);
      statement.bind = (...values) => {
        const bound = bind(...values);
        plans.set(bound, db.prepare(`EXPLAIN QUERY PLAN ${sql}`).bind(...values));
        return bound;
      };
      return statement;
    },
    async batch<T>(statements: D1PreparedStatement[]) {
      const rows = await db.batch<T>(statements);
      for (const statement of statements) {
        const plan = plans.get(statement);
        if (!plan) continue;
        const { results } = await plan.all<{ detail: string }>();
        details.push(...results.map(row => row.detail));
      }
      return rows;
    },
  });
  const result = await getReviewCandidates(observed, "alice", {
    includeLearned: true, includeNew: false, now: new Date("2026-12-09T12:00:00.000Z"),
  });
  expect(result.candidates.map(c => c.phraseId)).toEqual(["c-race"]);
  expect(details.join(" ")).toContain("idx_phrase_practice_state_user_due");
});
