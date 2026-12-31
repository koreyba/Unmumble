import { beforeAll, beforeEach, it, expect, vi } from "vitest";
import { applyD1Migrations, type D1Migration } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { PATCH } from "@/app/api/phrases/route";
import { planPracticeTimeReorder } from "@/lib/practice-time-groups";

const db = env.DB;
const user = { subject: "reorder" };
const origin = "https://unmumble.test";
const previous = "2024-01-03T13:00:00.000Z";
const target = "2024-01-02T13:00:00.000Z";
const status = "learning_now";
const move = (id: string) => ({ id, status, previous_updated_at: previous, updated_at: target });
const prepare = vi.fn((sql: string) => db.prepare(sql));
vi.mock("@/db", () => ({ getD1: () => ({ prepare, batch: db.batch.bind(db) }) }));
vi.mock("@/lib/auth", () => ({ getCurrentUser: async () => user, LEGACY_OWNER_EMAIL: "" }));

function patch(body: object) {
  return PATCH(new Request(origin + "/api/phrases", {
    method: "PATCH", body: JSON.stringify(body), headers: { origin, "content-type": "application/json" },
  }));
}

beforeAll(async () => {
  await applyD1Migrations(db, (env as Env & { TEST_MIGRATIONS: D1Migration[] }).TEST_MIGRATIONS);
});

beforeEach(async () => {
  await db.batch([
    db.prepare("DELETE FROM phrases WHERE id GLOB 'sort-[0-9]*'"),
    db.prepare("DELETE FROM users WHERE id='reorder'"),
    db.prepare("INSERT INTO users (id,email,display_name,created_at,updated_at) VALUES ('reorder','reorder@example.org','Tester','now','now')"),
    db.prepare(`WITH RECURSIVE seq(i) AS (SELECT 0 UNION ALL SELECT i+1 FROM seq WHERE i<999)
      INSERT INTO phrases (id,text,pattern,translation,source_type,owner_id,card_key,created_at,updated_at)
      SELECT 'sort-'||i,'word '||i,'','','custom','reorder','t:'||i,'now','now' FROM seq`),
    db.prepare(`INSERT INTO phrase_progress (user_id,phrase_id,status,created_at,updated_at)
      SELECT 'reorder',id,?,'now',? FROM phrases WHERE owner_id='reorder'`).bind(status, previous),
  ]);
  prepare.mockClear();
});

for (const sort of ["added_asc", "added_desc"] as const) {
  it.each([199, 200, 201, 1000])("persists " + sort + " for a collision in %i cards in one statement", async count => {
    const cards = Array.from({ length: count }, (_, i) => ({ id: `sort-${i}`, updated_at: previous }));
    const last = cards[count - 1].id;
    const middle = Math.floor(count / 2);
    const updates = planPracticeTimeReorder("earlier", cards, last, middle, sort, new Date("2025-01-01"));
    const response = await patch({ reorders: updates.map(item => ({ ...move(item.id), ...item })) });
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ ok: true, reorders: updates.map(item => ({ ...item, status })) });
    const rows = await db.prepare(`SELECT phrase_id FROM phrase_progress WHERE user_id='reorder' AND CAST(substr(phrase_id, 6) AS INTEGER) < ?
      ORDER BY updated_at ${sort === "added_asc" ? "ASC" : "DESC"}, CAST(substr(phrase_id, 6) AS INTEGER)`).bind(count).all<{ phrase_id: string }>();
    expect(rows.results.map(r => r.phrase_id)).toEqual([...cards.slice(0, middle).map(c => c.id), last, ...cards.slice(middle, -1).map(c => c.id)]);
    expect(prepare).toHaveBeenCalledTimes(1);
  });
}

it.each(["single", "batch"])("refuses a stale %s after the other device moved the card", async mode => {
  await db.prepare("UPDATE phrase_progress SET updated_at='later' WHERE phrase_id='sort-1'").run();
  const response = await patch(mode === "single" ? move("sort-1") : { reorders: [move("sort-0"), move("sort-1")] });
  expect(response.status).toBe(409);
  expect((await db.prepare("SELECT updated_at FROM phrase_progress WHERE phrase_id IN ('sort-0','sort-1') ORDER BY phrase_id")
    .all()).results).toEqual([{ updated_at: previous }, { updated_at: "later" }]);
});

it("never restores the previous status or revives a removed card", async () => {
  await db.prepare("UPDATE phrase_progress SET status='to_learn' WHERE phrase_id='sort-1'").run();
  expect((await patch(move("sort-1"))).status).toBe(409);
  expect(await db.prepare("SELECT status FROM phrase_progress WHERE phrase_id='sort-1'").first("status")).toBe("to_learn");
  await db.prepare("DELETE FROM phrase_progress WHERE phrase_id='sort-1'").run();
  expect((await patch(move("sort-1"))).status).toBe(409);
  expect(await db.prepare("SELECT status FROM phrase_progress WHERE phrase_id='sort-1'").first()).toBeNull();
});

it("rejects malformed, duplicate and inaccessible moves before touching any row", async () => {
  const first = move("sort-0");
  for (const bad of [first, null, { ...move("sort-1"), previous_updated_at: 4 }, { ...move("sort-1"), status: "pick" }]) {
    expect((await patch({ reorders: [first, bad] })).status).toBe(400);
  }
  await db.prepare("UPDATE phrases SET owner_id=NULL WHERE id='sort-1'").run();
  expect((await patch({ reorders: [first, move("sort-1")] })).status).toBe(409);
  expect(await db.prepare("SELECT COUNT(*) AS n FROM phrase_progress WHERE updated_at=?").bind(target).first("n")).toBe(0);
});

it("does indexed lookups for the request, including legacy learned status", async () => {
  await db.prepare("UPDATE phrase_progress SET status='learned' WHERE phrase_id='sort-1'").run();
  const entry = { ...move("sort-1"), status: "learnt" };
  expect((await patch(entry)).status).toBe(200);
  expect(await db.prepare("SELECT status FROM phrase_progress WHERE phrase_id='sort-1'").first("status")).toBe("learned");
  const plan = await db.prepare("EXPLAIN QUERY PLAN " + prepare.mock.calls[0][0])
    .bind(JSON.stringify([entry]), user.subject, 1, user.subject).all<{ detail: string }>();
  const steps = plan.results.map(row => row.detail);
  for (const table of ["current", "p", "target"]) {
    expect(steps.some(detail => detail.startsWith("SEARCH " + table + " USING")), steps.join("\n")).toBe(true);
  }
});
