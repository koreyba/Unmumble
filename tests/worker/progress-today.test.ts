/// <reference types="@cloudflare/vitest-plugin/types" />
import { env } from "cloudflare:workers";
import { applyD1Migrations, type D1Migration } from "cloudflare:test";
import { beforeAll, expect, it, vi } from "vitest";
import { POST } from "@/app/api/practice-memory/route";
import * as today from "@/lib/progress/today";
import { AUTHENTICATED_USER_HEADER, encodeUserContext } from "@/lib/user-context";

const cards = ["today-first", "today-second", "today-third"];
const demo = "demo:play-test";

beforeAll(async () => {
  await applyD1Migrations(env.DB, (env as Env & { TEST_MIGRATIONS: D1Migration[] }).TEST_MIGRATIONS);
  await env.DB.batch([
    ...cards.map(id => env.DB.prepare(`
      INSERT INTO phrases (id, text, pattern, source_type, created_at, updated_at)
      VALUES (?1, ?1, 'x', 'preset', 'x', 'x')
    `).bind(id)),
    ...["learner", "order", "offline", demo].flatMap(user => [
      env.DB.prepare("INSERT INTO users (id, created_at, updated_at) VALUES (?, 'x', 'x')").bind(user),
      ...cards.map(id => env.DB.prepare(`
        INSERT INTO phrase_progress (user_id, phrase_id, status, created_at, updated_at)
        VALUES (?, ?, 'learning_now', 'x', 'x')
      `).bind(user, id)),
    ]),
  ]);
});

async function review(subject: string, phraseId = cards[0]) {
  const origin = "https://unmumble.test";
  // Avoid midnight between the POST and its immediate correction.
  const timeZone = new Date().getUTCHours() < 12 ? "Asia/Singapore" : "America/Chicago";
  const response = await POST(new Request(origin + "/api/practice-memory", {
    method: "POST",
    headers: {
      origin, "Content-Type": "application/json",
      [AUTHENTICATED_USER_HEADER]: encodeUserContext({ subject, email: "", name: subject }),
    },
    body: JSON.stringify({ phraseId, rating: "good", timeZone }),
  }));
  expect(response.status).toBe(200);
  return response.json<{ result: { ok: boolean }; progress?: today.TodayProgress }>();
}

it("returns the daily total and goal after a review, without crediting its correction", async () => {
  expect((await review("learner")).progress).toEqual({ today: 1, goal: 5, credited: true });
  expect((await review("learner")).progress).toEqual({ today: 1, goal: 5, credited: false });
  await env.DB.prepare("INSERT INTO progress_settings (user_id, goal) VALUES ('learner', 10)").run();
  expect((await review("learner", cards[1])).progress).toEqual({ today: 2, goal: 10, credited: true });
  expect(await review(demo)).not.toHaveProperty("progress");
});

it("uses the first event by timestamp and id, scoped to this local date and account", async () => {
  const now = new Date("2026-03-29T21:59:59.999Z");
  const insert = (id: string, time: string, phraseId = cards[0], user = "order") => env.DB.prepare(`
    INSERT INTO phrase_practice_events (id, user_id, phrase_id, rating, practiced_at)
    VALUES (?, ?, ?, 'good', ?)
  `).bind(id, user, phraseId, time);
  await env.DB.batch([
    insert("yesterday", "2026-03-28T22:59:59.999Z"),
    insert("b", "2026-03-28T23:00:00.000Z"),
    insert("a", "2026-03-28T23:00:00.000Z"),
    insert("later", now.toISOString()),
    insert("future", "2026-03-29T22:00:00.000Z", cards[1]),
    insert("other", now.toISOString(), cards[2], "learner"),
  ]);
  const read = (eventId: string) => today.getTodayProgress(
    env.DB, "order", { phraseId: cards[0], eventId, debounced: false }, "Europe/Zagreb", now,
  );
  expect(await read("a")).toEqual({ today: 1, goal: 5, credited: true });
  for (const id of ["yesterday", "b", "later", "missing"]) {
    expect(await read(id)).toEqual({ today: 1, goal: 5, credited: false });
  }
});

it("does not fail or repeat the saved review when optional feedback is unavailable", async () => {
  const failure = vi.spyOn(today, "getTodayProgress").mockRejectedValueOnce(new Error("Unavailable"));
  try {
    const result = await review("offline");
    expect(result.result.ok).toBe(true);
    expect(result).not.toHaveProperty("progress");
    expect(await env.DB.prepare("SELECT count(*) AS n FROM phrase_practice_events WHERE user_id = 'offline'")
      .first("n")).toBe(1);
  } finally {
    failure.mockRestore();
  }
});
