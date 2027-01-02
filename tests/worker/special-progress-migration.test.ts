/// <reference types="@cloudflare/vitest-plugin/types" />
import { env } from "cloudflare:workers";
import { applyD1Migrations, type D1Migration } from "cloudflare:test";
import { expect, it } from "vitest";
import { getProgress } from "@/lib/progress/store";

it("preserves all six tracks and the weekly league across the badge journal migration", async () => {
  const { DB: db, TEST_MIGRATIONS: migrations } = env as Env & { TEST_MIGRATIONS: D1Migration[] };
  await applyD1Migrations(db, migrations.filter(({ name }) => name < "0044_"));
  await db.batch([
    db.prepare(`INSERT INTO users (id, created_at, updated_at) VALUES ('member', '2025-11-01T10:00:00Z', 'x')`),
    db.prepare(`INSERT INTO progress_settings (user_id, goal, league_alias) VALUES ('member', 10, 'PLAYER')`),
    db.prepare(`INSERT INTO phrases (id, text, pattern, source_type, created_at, updated_at)
      VALUES ('card', 'word', '', 'preset', 'x', 'x')`),
    db.prepare(`INSERT INTO phrase_progress (user_id, phrase_id, status, created_at, updated_at)
      VALUES ('member', 'card', 'learned', 'x', 'x')`),
    db.prepare(`INSERT INTO phrase_practice_events (id, user_id, phrase_id, practiced_at, rating) VALUES
      ('intro', 'member', 'card', '2026-04-04T10:00:00.000Z', 'good'),
      ('return', 'member', 'card', '2026-04-05T10:00:00.000Z', 'again')`),
    db.prepare("INSERT INTO progress_listens (user_id, phrase_id) VALUES ('member', 'card')"),
    db.prepare(`INSERT INTO saved_videos (id, user_id, youtube_video_id, first_played_at, created_at, updated_at)
      VALUES ('video', 'member', 'abc123abc45', '2026-04-04T10:00:00Z', 'x', 'x')`),
    db.prepare("INSERT INTO progress_chat_start (user_id, prior_uses) VALUES ('member', 1)"),
  ]);
  const now = new Date("2026-04-05T10:00:00.000Z");
  const read = () => getProgress(db, "member", "Europe/Zagreb", now);
  // The current reader also expects the later language columns. Verify the
  // legacy opt-in before upgrading, then compare the migrated award snapshot.
  expect(await db.prepare("SELECT goal, league_alias FROM progress_settings").first())
    .toEqual({ goal: 10, league_alias: "PLAYER" });
  await applyD1Migrations(db, migrations);
  const before = await read();
  expect(before.personal).toMatchObject({ goal: 10, stars: 6, xp: 32, recall: 0, streak: 2 });
  expect(before.league?.rows).toMatchObject([{ rank: 1, points: 2, me: true }]);

  const claim = () => getProgress(db, "member", "Europe/Zagreb", now, { claim: true });
  const { newStars, ...after } = await claim();
  expect(newStars).toEqual({ saved: 1, reviews: 1, learned: 1, listened: 1, videos: 1, words: 1 });
  expect(after).toEqual(before);
  expect(await claim()).toEqual(before);
  expect((await db.prepare("SELECT badge_id FROM special_badge_events").all()).results).toEqual([{ badge_id: "explorer" }]);
});
