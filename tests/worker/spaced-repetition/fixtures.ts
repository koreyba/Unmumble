import { env } from "cloudflare:workers";
import { expect } from "vitest";
import { recordPracticeReviews } from "@/lib/vocabulary/spaced-repetition";

export const db = env.DB;

export async function resetReviewCards() {
  await db.batch([
    // The user cascade test leaves c-temp with a NULL owner.
    db.prepare("DELETE FROM phrases WHERE owner_id IN ('alice', 'bob', 'temp-user') OR id = 'c-temp'"),
    db.prepare("DELETE FROM users WHERE id IN ('alice', 'bob', 'temp-user')"),
    db.prepare("INSERT INTO users (id, email, display_name, created_at, updated_at) VALUES ('alice', 'alice@example.org', 'Alice', '2026-12-01T00:00:00.000Z', '2026-12-01T00:00:00.000Z'), ('bob', 'bob@example.org', 'Bob', '2026-12-01T00:00:00.000Z', '2026-12-01T00:00:00.000Z'), ('temp-user', 'temp@example.org', 'Temp', '2026-12-01T00:00:00.000Z', '2026-12-01T00:00:00.000Z')"),
    db.prepare(`INSERT INTO phrases (id, text, pattern, translation, source_type, owner_id, card_key, created_at, updated_at) VALUES
      ('c-to-learn', 'put off', 'put off', 'откладывать', 'custom', 'alice', 'k1', '2026-12-01T00:00:00.000Z', '2026-12-01T00:00:00.000Z'),
      ('c-learn-1', 'run into', 'run into', 'случайно встретить', 'custom', 'alice', 'k2', '2026-12-01T00:00:00.000Z', '2026-12-01T00:00:00.000Z'),
      ('c-learn-2', 'run into', 'run into', 'врезаться', 'custom', 'alice', 'k3', '2026-12-01T00:00:00.000Z', '2026-12-01T00:00:00.000Z'),
      ('c-learn-3', 'figure out', 'figure out', 'разобраться', 'custom', 'alice', 'k4', '2026-12-01T00:00:00.000Z', '2026-12-01T00:00:00.000Z'),
      ('c-learned-1', 'show up', 'show up', 'появиться', 'custom', 'alice', 'k5', '2026-12-01T00:00:00.000Z', '2026-12-01T00:00:00.000Z'),
      ('c-learned-new', 'give up', 'give up', 'сдаваться', 'custom', 'alice', 'k6', '2026-12-01T00:00:00.000Z', '2026-12-01T00:00:00.000Z'),
      ('c-delete-me', 'drop by', 'drop by', 'заглянуть', 'custom', 'alice', 'k7', '2026-12-01T00:00:00.000Z', '2026-12-01T00:00:00.000Z'),
      ('c-future', 'call off', 'call off', 'отменить', 'custom', 'alice', 'k8', '2026-12-01T00:00:00.000Z', '2026-12-01T00:00:00.000Z'),
      ('c-rollback', 'look up', 'look up', 'искать', 'custom', 'alice', 'k9', '2026-12-01T00:00:00.000Z', '2026-12-01T00:00:00.000Z'),
      ('c-race', 'bring up', 'bring up', 'поднять тему', 'custom', 'alice', 'k10', '2026-12-01T00:00:00.000Z', '2026-12-01T00:00:00.000Z'),
      ('c-bob', 'hold on', 'hold on', 'подождать', 'custom', 'bob', 'k11', '2026-12-01T00:00:00.000Z', '2026-12-01T00:00:00.000Z'),
      ('c-temp', 'take off', 'take off', 'взлететь', 'custom', 'temp-user', 'k12', '2026-12-01T00:00:00.000Z', '2026-12-01T00:00:00.000Z')`),
    db.prepare(`INSERT INTO phrase_progress (user_id, phrase_id, status, created_at, updated_at) VALUES
      ('alice', 'c-to-learn', 'to_learn', '2026-12-01T00:00:00.000Z', '2026-12-01T00:00:00.000Z'),
      ('alice', 'c-learn-1', 'learning_now', '2026-12-01T00:00:00.000Z', '2026-12-01T01:00:00.000Z'),
      ('alice', 'c-learn-2', 'learning_now', '2026-12-01T00:00:00.000Z', '2026-12-01T02:00:00.000Z'),
      ('alice', 'c-learn-3', 'learning_now', '2026-12-01T00:00:00.000Z', '2026-12-01T03:00:00.000Z'),
      ('alice', 'c-learned-1', 'learnt', '2026-12-01T00:00:00.000Z', '2026-12-01T04:00:00.000Z'),
      ('alice', 'c-learned-new', 'learned', '2026-12-01T00:00:00.000Z', '2026-12-01T05:00:00.000Z'),
      ('alice', 'c-delete-me', 'learning_now', '2026-12-01T00:00:00.000Z', '2026-12-01T06:00:00.000Z'),
      ('alice', 'c-future', 'learning_now', '2026-12-01T00:00:00.000Z', '2026-12-01T07:00:00.000Z'),
      ('alice', 'c-rollback', 'learning_now', '2026-12-01T00:00:00.000Z', '2026-12-01T08:00:00.000Z'),
      ('alice', 'c-race', 'learning_now', '2026-12-01T00:00:00.000Z', '2026-12-01T09:00:00.000Z'),
      ('alice', 'a01', 'learning_now', '2026-12-01T00:00:00.000Z', '2026-12-01T10:00:00.000Z'),
      ('alice', 'a02', 'pick', '2026-12-01T00:00:00.000Z', '2026-12-01T11:00:00.000Z'),
      ('alice', 'a03', 'learning_now', '2026-12-01T00:00:00.000Z', '2026-12-01T12:00:00.000Z'),
      ('bob', 'a01', 'learning_now', '2026-12-01T00:00:00.000Z', '2026-12-01T00:00:00.000Z'),
      ('bob', 'c-bob', 'learning_now', '2026-12-01T00:00:00.000Z', '2026-12-01T00:00:00.000Z'),
      ('temp-user', 'c-temp', 'learning_now', '2026-12-01T00:00:00.000Z', '2026-12-01T00:00:00.000Z')`),
  ]);
}

export async function seedReviewedMeanings() {
  const first = await recordPracticeReviews(db, "alice", [
    { phraseId: "c-learn-1", rating: "again", errorContext: "blanked out" },
    { phraseId: "c-learn-2", rating: "good" },
  ], new Date("2026-12-02T10:00:00.000Z"));
  expect(first.recorded).toBe(2);
  const next = await recordPracticeReviews(db, "alice", [
    { phraseId: "c-learn-1", rating: "good" },
  ], new Date("2026-12-02T10:20:00.000Z"));
  expect(next.recorded).toBe(1);
}
