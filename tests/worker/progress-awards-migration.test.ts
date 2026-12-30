/// <reference types="@cloudflare/vitest-plugin/types" />
import { env } from "cloudflare:workers";
import { applyD1Migrations, type D1Migration } from "cloudflare:test";
import { expect, it } from "vitest";
import { getProgress } from "@/lib/progress/store";

it("keeps all three legacy awards without granting the inserted milestone twice", async () => {
  const migrations = (env as Env & { TEST_MIGRATIONS: D1Migration[] }).TEST_MIGRATIONS;
  await applyD1Migrations(env.DB, migrations.filter(({ name }) => name < "0040_"));
  await env.DB.batch([
    env.DB.prepare("INSERT INTO users (id, created_at, updated_at) VALUES ('existing', 'x', 'x')"),
    env.DB.prepare(`
      INSERT INTO progress_awards (user_id, track, stars) VALUES
        ('existing', 'saved', 1), ('existing', 'reviews', 2), ('existing', 'learned', 3)
    `),
  ]);
  await applyD1Migrations(env.DB, migrations);
  const claim = () => getProgress(env.DB, "existing", "UTC", new Date(), { claim: true });
  for (const result of [await claim(), await claim()]) {
    expect(result.personal.badges.map(badge => badge.stars)).toEqual([1, 2, 4, 0, 0, 0]);
    expect(result.personal.xp).toBe(35);
    expect(result).not.toHaveProperty("newStars");
  }
  const update = env.DB.prepare("UPDATE progress_awards SET level = ? WHERE user_id = 'existing' AND track = 'learned'");
  for (const invalid of [-1, 1.5, "invalid"]) {
    await expect(update.bind(invalid).run()).rejects.toThrow(/CHECK constraint/);
  }
  await update.bind(10000).run();
  expect((await claim()).personal.stars).toBe(10003);
});
