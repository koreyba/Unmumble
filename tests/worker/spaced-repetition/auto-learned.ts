import { expect, it } from "vitest";
import {
  deletePracticeEvent,
  getPracticeSummary,
  getReviewBoard,
  recordPracticeReviews,
  restorePracticeEvent,
  setAutoMoveToLearned,
} from "@/lib/vocabulary/spaced-repetition";
import { db } from "./fixtures";

it("moves a card to Learned at the threshold unless automatic moves are disabled", async () => {
  const userId = "auto-user";
  const at = "2026-01-01T00:00:00.000Z";
  await db.batch([
    db.prepare("INSERT INTO users (id, email, display_name, created_at, updated_at) VALUES (?, 'auto@example.org', 'Auto', ?, ?)").bind(userId, at, at),
    db.prepare(`INSERT INTO phrases (id, text, pattern, translation, source_type, owner_id, card_key, created_at, updated_at) VALUES
      ('m-off', 'off word', 'off word', 'один', 'custom', 'auto-user', 'mk1', ?1, ?1),
      ('m-on', 'on word', 'on word', 'два', 'custom', 'auto-user', 'mk2', ?1, ?1),
      ('m-to-learn', 'later word', 'later word', 'три', 'custom', 'auto-user', 'mk3', ?1, ?1)`).bind(at),
    db.prepare(`INSERT INTO phrase_progress (user_id, phrase_id, status, created_at, updated_at) VALUES
      ('auto-user', 'm-off', 'learning_now', ?1, ?1),
      ('auto-user', 'm-on', 'learning_now', ?1, ?1),
      ('auto-user', 'm-to-learn', 'to_learn', ?1, ?1)`).bind(at),
  ]);
  const progress = (phraseId: string) => db.prepare("SELECT status, updated_at FROM phrase_progress WHERE user_id = ? AND phrase_id = ?")
    .bind(userId, phraseId).first<{ status: string; updated_at: string }>();
  const log = async (phraseId: string, rating: "again" | "hard" | "good" | "easy", when: Date) =>
    (await recordPracticeReviews(db, userId, [{ phraseId, rating }], when, { includeUndoMeta: true })).results[0];
  /** Answers Good on each due date and returns the last result with its time. */
  const answerGood = async (phraseId: string, times: number) => {
    let when = new Date("2026-01-01T10:00:00.000Z");
    let last = await log(phraseId, "good", when);
    for (let i = 1; i < times; i += 1) {
      expect(last.movedToLearned).toBeUndefined();
      when = new Date(last.practice!.nextReviewAt);
      last = await log(phraseId, "good", when);
    }
    return { last, when };
  };

  await setAutoMoveToLearned(db, userId, false);
  expect((await getReviewBoard(db, userId)).autoMoveToLearned).toBe(false);
  expect((await answerGood("m-off", 5)).last.movedToLearned).toBeUndefined();
  expect((await progress("m-off"))?.status).toBe("learning_now");

  await setAutoMoveToLearned(db, userId, true);
  expect((await getReviewBoard(db, userId)).autoMoveToLearned).toBe(true);
  // Turning it on moves nothing by itself, and To Learn cards never jump to Learned.
  expect((await progress("m-off"))?.status).toBe("learning_now");
  expect((await answerGood("m-to-learn", 5)).last.movedToLearned).toBeUndefined();
  expect((await progress("m-to-learn"))?.status).toBe("to_learn");

  // A word that was already past the threshold moves on its next answer, and undoing that answer returns it.
  const matureAt = new Date((await getPracticeSummary(db, userId, "m-off"))!.nextReviewAt);
  const minutesLater = (minutes: number) => new Date(matureAt.getTime() + minutes * 60_000);
  const moved = await log("m-off", "good", matureAt);
  expect(moved.movedToLearned).toBe(true);
  await deletePracticeEvent(db, userId, "m-off", moved.eventId!, minutesLater(1));
  expect((await progress("m-off"))?.status).toBe("learning_now");

  // The same holds when only the corrected grade made the move.
  await setAutoMoveToLearned(db, userId, false);
  expect((await log("m-off", "good", minutesLater(2))).movedToLearned).toBeUndefined();
  await setAutoMoveToLearned(db, userId, true);
  const corrected = await log("m-off", "easy", minutesLater(3));
  expect(corrected).toMatchObject({ debounced: true, movedToLearned: true });
  await restorePracticeEvent(
    db, userId, "m-off", corrected.eventId!, "good", "", { rating: "easy", errorContext: "" }, minutesLater(4), true,
  );
  expect((await progress("m-off"))?.status).toBe("learning_now");

  // The first practice plus four Good answers, as the hint in Review says.
  const { last, when } = await answerGood("m-on", 5);
  expect(last.movedToLearned).toBe(true);
  expect(await progress("m-on")).toEqual({ status: "learnt", updated_at: when.toISOString() });
  const later = (minutes: number) => new Date(when.getTime() + minutes * 60_000);
  const boardIds = async () => {
    const board = await getReviewBoard(db, userId, later(10));
    return [...board.dueToday, ...board.problematic, ...board.upcoming, ...board.unpracticed].map(i => i.phraseId);
  };
  expect(await boardIds()).not.toContain("m-on");

  // Correcting the grade in the same session returns the card, and correcting it back moves it again.
  expect((await log("m-on", "again", later(1))).movedToLearned).toBeUndefined();
  expect((await progress("m-on"))?.status).toBe("learning_now");
  const regraded = await log("m-on", "easy", later(2));
  expect(regraded).toMatchObject({ debounced: true, movedToLearned: true });

  // Undo of that correction restores the grade and the category together.
  const restored = await restorePracticeEvent(
    db, userId, "m-on", regraded.eventId!, "again", "", { rating: "easy", errorContext: "" }, later(3),
  );
  expect(restored.ok).toBe(true);
  expect((await progress("m-on"))?.status).toBe("learning_now");
  expect((await log("m-on", "good", later(4))).movedToLearned).toBe(true);
  await deletePracticeEvent(db, userId, "m-on", regraded.eventId!, later(5));
  expect((await progress("m-on"))?.status).toBe("learning_now");
  expect(await boardIds()).toContain("m-on");

  // A manual move is the user's choice, so deleting practice never reverts it.
  const manual = await log("m-on", "hard", later(60));
  await db.prepare("UPDATE phrase_progress SET status = 'learnt', updated_at = ? WHERE user_id = ? AND phrase_id = 'm-on'")
    .bind(later(61).toISOString(), userId).run();
  await deletePracticeEvent(db, userId, "m-on", manual.eventId!, later(62));
  expect((await progress("m-on"))?.status).toBe("learnt");
});
