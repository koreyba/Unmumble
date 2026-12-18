/// <reference types="@cloudflare/vitest-plugin/types" />
import { env } from "cloudflare:workers";
import { applyD1Migrations, type D1Migration } from "cloudflare:test";
import { expect, it, vi } from "vitest";
import { POST } from "../../app/api/examples/route";

vi.mock("@/db", () => ({ getD1: () => env.DB }));
vi.mock("@/lib/auth", () => ({ getCurrentUser: async () => ({ subject: "alice" }) }));

it("activates a distinct catalog card when saving a clip and rejects a duplicate without writing", async () => {
  const db = env.DB;
  await applyD1Migrations(db, (env as Env & { TEST_MIGRATIONS: D1Migration[] }).TEST_MIGRATIONS);
  await db.batch([
    db.prepare("INSERT INTO users (id, created_at, updated_at) VALUES ('alice', 0, 0)"),
    db.prepare(`INSERT INTO phrases (id, text, pattern, source_type, owner_id, translation, created_at, updated_at)
      VALUES ('personal', 'TELL HIM', '', 'custom', 'alice', 'скажи, сообщи', 0, 0)`),
    db.prepare("UPDATE phrases SET translation = 'Скажи' WHERE id = 'a01'"),
    db.prepare(`INSERT INTO phrase_progress (user_id, phrase_id, status, created_at, updated_at)
      VALUES ('alice','personal','learnt',0,0), ('alice','a01','pick',0,0)`),
  ]);
  const save = (caption: string) => POST(new Request("https://example.org/api/examples", {
    method: "POST",
    body: JSON.stringify({ phraseId: "a01", provider: "tatoeba", externalId: "42", query: "tell him", caption }),
  }));
  const status = () => db.prepare("SELECT status FROM phrase_progress WHERE user_id = 'alice' AND phrase_id = 'a01'").first("status");
  expect((await save("duplicate")).status).toBe(409);
  expect(await status()).toBe("pick");
  expect(await db.prepare("SELECT 1 FROM phrase_examples WHERE user_id = 'alice'").first()).toBeNull();
  await db.prepare("UPDATE phrases SET translation = 'передай' WHERE id = 'a01'").run();
  expect((await save("first")).status).toBe(201);
  expect(await status()).toBe("to_learn");
  await db.prepare("UPDATE phrase_progress SET status = 'pick' WHERE user_id = 'alice' AND phrase_id = 'a01'").run();
  expect((await save("updated")).status).toBe(200);
  expect(await status()).toBe("to_learn");
  expect(await db.prepare("SELECT caption FROM phrase_examples WHERE phrase_id = 'a01'").first("caption")).toBe("updated");
});
