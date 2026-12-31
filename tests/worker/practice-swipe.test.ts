import { beforeAll, beforeEach, expect, it, vi } from "vitest";
import { applyD1Migrations, type D1Migration } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { recordPracticeReviews } from "@/lib/vocabulary/spaced-repetition";
import { GET, PUT, DELETE } from "@/app/api/phrases/route";

const db = env.DB;
const user = { subject: "swiper", email: "swipe@example.org", name: "Tester" };
vi.mock("@/db", () => ({ getD1: () => db }));
vi.mock("@/lib/auth", () => ({ getCurrentUser: async () => user, LEGACY_OWNER_EMAIL: "" }));

function request(method: string, id: string, data?: object) {
  return new Request("https://unmumble.test/api/phrases?id=" + id, {
    method,
    ...(data ? { headers: { "Content-Type": "application/json" }, body: JSON.stringify(data) } : {}),
  });
}

async function current(id: string) {
  const result = await GET(request("GET", id));
  expect(result.status).toBe(200);
  const { phrases } = await result.json() as { phrases: Record<string, string>[] };
  return phrases[0];
}

beforeAll(async () => {
  await applyD1Migrations(db, (env as Env & { TEST_MIGRATIONS: D1Migration[] }).TEST_MIGRATIONS);
});

beforeEach(async () => {
  await db.batch([
    db.prepare("DELETE FROM phrases WHERE id IN ('swipe-custom','swipe-preset')"),
    db.prepare("DELETE FROM users WHERE id='swiper'"),
    db.prepare("INSERT INTO users (id,email,display_name,created_at,updated_at) VALUES ('swiper','swipe@example.org','Tester','now','now')"),
    db.prepare(`INSERT INTO phrases (id,text,pattern,translation,context,source_type,owner_id,card_key,created_at,updated_at)
      VALUES ('swipe-custom','saved phrase','','original','personal','custom','swiper','t:original','now','now'),
             ('swipe-preset','shared phrase','','original','shared','preset',NULL,'','now','now')`),
    db.prepare(`INSERT INTO phrase_progress (user_id,phrase_id,status,created_at,updated_at)
      VALUES ('swiper','swipe-custom','learnt','now','then'),('swiper','swipe-preset','learned','now','then')`),
  ]);
});

for (const id of ["swipe-custom", "swipe-preset"]) {
  it("preserves a rating newer than the swiped board for " + id, async () => {
    const previous = { ...await current(id), boardEvaluatedAt: "2026-12-31T12:00:00.000Z" };
    const result = await recordPracticeReviews(db, user.subject, [{ phraseId: id, rating: "good" }],
      new Date("2026-12-31T12:00:01.000Z"));
    expect(result.results[0].ok).toBe(true);
    expect((await DELETE(request("DELETE", id, { previous }))).status).toBe(409);
    expect(await db.prepare("SELECT last_rating FROM phrase_practice_state WHERE user_id = ? AND phrase_id = ?")
      .bind(user.subject, id).first("last_rating")).toBe("good");
    const fresh = { ...previous, boardEvaluatedAt: "2026-12-31T12:00:02.000Z" };
    expect((await DELETE(request("DELETE", id, { previous: fresh }))).status).toBe(200);
  });

  it("preserves a concurrent translation edit during Undo for " + id, async () => {
    const previous = await current(id);
    const saved = await PUT(request("PUT", id, { id, text: previous.text, translation: "later edit", previous }));
    expect(saved.status).toBe(200);
    expect(await current(id)).toMatchObject({ updated_at: previous.updated_at, translation: "later edit" });
    expect((await DELETE(request("DELETE", id, { previous }))).status).toBe(409);
    expect(await current(id)).toMatchObject({ status: "learnt", translation: "later edit" });
  });

  it("rejects malformed or outdated swipes and accepts an unchanged " + id, async () => {
    const previous = await current(id);
    expect((await DELETE(request("DELETE", id, { previous: {} }))).status).toBe(400);
    for (const key of ["text", "context", "status", "updated_at"]) {
      const stale = { ...previous, [key]: key === "status" ? "to_learn" : "old value" };
      expect((await DELETE(request("DELETE", id, { previous: stale }))).status).toBe(409);
    }
    expect((await DELETE(request("DELETE", id, { previous }))).status).toBe(200);
    expect((await current(id))?.status).toBe(id === "swipe-custom" ? undefined : "pick");
  });

  it("keeps id-only mobile removal working for " + id, async () => {
    expect((await DELETE(request("DELETE", id))).status).toBe(200);
    expect((await current(id))?.status).toBe(id === "swipe-custom" ? undefined : "pick");
  });
}
