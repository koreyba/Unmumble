/// <reference types="@cloudflare/vitest-plugin/types" />
import { env } from "cloudflare:workers";
import { applyD1Migrations, type D1Migration } from "cloudflare:test";
import { beforeAll, expect, it } from "vitest";
import { getProgress } from "@/lib/progress/store";

const now = new Date("2026-04-05T10:00:00.000Z");
const members = [0, 5, 4, 8, 1, 0, 7, 4, 1, 8, 5, 2].map((points, index) => ({
  id: `member-${index}`, alias: String.fromCharCode(65 + index), shareName: index % 2 === 0, points,
}));
const cards = Array.from({ length: 8 }, (_, i) => `league-card-${i}`);

beforeAll(async () => {
  await applyD1Migrations(env.DB, (env as Env & { TEST_MIGRATIONS: D1Migration[] }).TEST_MIGRATIONS);
  await env.DB.batch([
    ...cards.map(id => env.DB.prepare(`
      INSERT INTO phrases (id, text, pattern, source_type, created_at, updated_at)
      VALUES (?, 'word', '', 'preset', 'x', 'x')
    `).bind(id)),
    ...members.flatMap(({ id, alias, points, shareName }) => [
      env.DB.prepare("INSERT INTO users (id, display_name, created_at, updated_at) VALUES (?, 'Player', 'x', 'x')").bind(id),
      env.DB.prepare("INSERT INTO progress_settings (user_id, league_alias, league_share_name) VALUES (?, ?, ?)")
        .bind(id, alias, Number(shareName)),
      ...cards.slice(0, points).map(card => env.DB.prepare(`
        INSERT INTO phrase_practice_events (id, user_id, phrase_id, practiced_at, rating)
        VALUES (?, ?, ?, ?, 'good')
      `).bind(id + card, id, card, now.toISOString())),
    ]),
  ]);
});

it("preserves tied ranks, nearest neighbors, gaps and privacy from every viewer's perspective", async () => {
  // Independent reference: rank everyone first, then select the visible subset.
  const ranked = [...members].sort((a, b) => b.points - a.points || a.alias.localeCompare(b.alias));
  for (const viewer of members) {
    const distance = (member: typeof viewer) => Math.abs(member.points - viewer.points);
    const neighbors = ranked.filter(m => m !== viewer).sort((a, b) => distance(a) - distance(b)).slice(0, 4);
    const visible = new Set([viewer, ...ranked.slice(0, 3), ...neighbors]);
    const above = ranked.filter(m => m.points > viewer.points).at(-1);
    const { league } = await getProgress(env.DB, viewer.id, "UTC", now);
    expect(league, viewer.alias).toEqual({
      participants: members.length,
      shareName: viewer.shareName,
      ...(above && viewer.points ? { gap: above.points - viewer.points } : {}),
      rows: ranked.filter(m => visible.has(m)).map(member => ({
        alias: member.alias,
        me: member === viewer,
        points: member.points,
        rank: ranked.findIndex(m => m.points === member.points) + 1,
        ...(member === viewer || (member.points && member.shareName) ? { name: "Player" } : {}),
      })),
    });
  }
});
