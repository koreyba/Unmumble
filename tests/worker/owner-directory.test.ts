/// <reference types="@cloudflare/vitest-plugin/types" />
import { env } from "cloudflare:workers";
import { applyD1Migrations, type D1Migration } from "cloudflare:test";
import { afterEach, beforeAll, beforeEach, expect, it, vi } from "vitest";
import { accountAiCosts } from "@/lib/subscriptions/ai-costs";
import { listAccounts } from "@/lib/subscriptions/directory";
import { addAiAttempt } from "./owner-attempt";

const db = env.DB;
const first = "2026-12-01T00:00:00.000Z";
const last = "2026-12-31T23:59:59.999Z";
const next = "2027-01-01T00:00:00.000Z";
const previous = "2026-11-30T23:59:59.999Z";
const empty = { usd: null, reported: 0, attempts: 0 };
const profile = (id: string, createdAt = first, email = "", name = "") =>
  db.prepare("INSERT INTO users (id, created_at, updated_at, email, display_name) VALUES (?1, ?2, ?2, ?3, ?4)")
    .bind(id, createdAt, email, name);

beforeAll(async () => {
  await applyD1Migrations(db, (env as Env & { TEST_MIGRATIONS: D1Migration[] }).TEST_MIGRATIONS);
});

beforeEach(async () => {
  await db.prepare("DELETE FROM users").run();
  vi.spyOn(Date, "now").mockReturnValue(Date.parse(last));
});

afterEach(() => {
  vi.restoreAllMocks();
});

it("keeps all pages stable across tied dates, duplicate emails, literal and international substring matches", async () => {
  const members = Array.from({ length: 43 }, (_, i) => ({
    id: "member-" + String(i).padStart(2, "0"),
    createdAt: i % 3 ? first : last,
    email: i < 2 ? "x@y.org" : i === 2 ? "also-x@y.org" : "",
    name: i === 3 ? "x@y.org" : i % 2 ? "Анна [*] Σίσυφος" : "",
  }));
  await db.batch([...members].reverse().map(({ id, createdAt, email, name }) => profile(id, createdAt, email, name)));
  const ordered = members.sort((a, b) => b.createdAt.localeCompare(a.createdAt) || a.id.localeCompare(b.id));
  const names = ordered.filter(member => member.name.includes("Анна"));
  for (const [query, matches] of [
    ["", ordered], ["X@y.org", ordered.filter(member => member.email || member.name.includes("@"))],
    ["[∅]", []], ["АнНА [*]", names], ["ΣΊΣΥΦΟΣ", names],
  ] as const) {
    for (let page = 0; page <= Math.ceil(matches.length / 20); page++) {
      const expected = matches.slice(page * 20, page * 20 + 20);
      expect(await listAccounts(env, query, page)).toEqual({
        total: matches.length, page, pageSize: 20,
        users: expected.map(member => ({ ...member, plan: "free", source: "free", aiMonth: empty })),
      });
    }
  }
});

it("counts terminal attempts once by UTC completion, falls back to update time and keeps history on detail", async () => {
  await db.batch(["mixed", "unknown", "zero", "idle"].map(id => profile(id)));
  await addAiAttempt("prev", "mixed", previous, 2);
  await addAiAttempt("start", "mixed", first, 0.125);
  await addAiAttempt("end", "mixed", last, 0.25, "failed");
  await addAiAttempt("future", "mixed", next, 4);
  await addAiAttempt("pending", "mixed", first, 8, "pending");
  await addAiAttempt("old", "idle", previous, 7);
  await addAiAttempt("free", "zero", first, 0);
  await addAiAttempt("negative", "unknown", first, -1);
  await addAiAttempt("missing", "unknown", first, null, "expired");
  await addAiAttempt("other", "unknown", first, 1);
  await db.batch([
    db.prepare("UPDATE ai_chat_assistant_attempts SET updated_at = ? WHERE id = 'prev'").bind(first),
    db.prepare(`UPDATE ai_chat_assistant_attempts SET completed_at = NULL, provider = NULL,
      configured_provider = 'openrouter' WHERE id = 'end'`),
    db.prepare("UPDATE ai_chat_assistant_attempts SET provider = 'other', configured_provider = 'openrouter' WHERE id = 'other'"),
  ]);

  const costs = async () => Object.fromEntries((await listAccounts(env, "", 0)).users.map(row => [row.id, row.aiMonth]));
  const detail = async () => (await accountAiCosts(db, ["mixed"])).get("mixed");
  const mixed = { usd: 0.375, attempts: 2, reported: 2 };
  expect(await costs()).toEqual({
    mixed, idle: empty, zero: { usd: 0, attempts: 1, reported: 1 }, unknown: { ...empty, attempts: 3 },
  });
  expect(await detail()).toEqual({ month: mixed, history: { usd: 6.375, attempts: 4, reported: 4 } });
  await db.prepare("DELETE FROM ai_chats WHERE id = 'end'").run();
  const remaining = { usd: 0.125, attempts: 1, reported: 1 };
  expect((await costs()).mixed).toEqual(remaining);
  expect(await detail()).toEqual({ month: remaining, history: { usd: 6.125, attempts: 3, reported: 3 } });
});

it("searches a whole email as a substring, including display names and accounts sharing the address", async () => {
  const email = "someone@example.org";
  await db.batch([
    profile("A", first, email), profile("B", first, email.toUpperCase()),
    profile("C", first, "also-" + email), profile("D", first, "", "Contact: " + email),
    profile("E", first, "", "somebody else"),
  ]);
  const result = await listAccounts(env, "SOMEONE@example.org", 0);
  expect(result.users.map(member => member.id)).toEqual(["A", "B", "C", "D"]);
});

it("keeps plan precedence and counts an attempt once across several billing sources", async () => {
  await db.batch([
    profile("member"),
    db.prepare("INSERT INTO access_gifts(user_id, plan) VALUES ('member','chrome')"),
    db.prepare(`INSERT INTO billing_sources(provider, external_id, user_id, revision, plan, status, period_end) VALUES
      ('old', 'a', 'member', 1, 'pro', 'revoked', ?1),
      ('new', 'b', 'member', 1, 'core', 'canceling', ?1),
      ('mock', 'c', 'member', 1, 'pro', 'active', ?1)`).bind(Date.parse(next)),
  ]);
  await addAiAttempt("only", "member", first, 0.125);
  const aiMonth = { usd: 0.125, reported: 1, attempts: 1 };
  expect((await listAccounts({ DB: db }, "", 0)).users).toMatchObject([
    { id: "member", plan: "core", source: "canceling", aiMonth },
  ]);
  expect((await listAccounts({ DB: db, BILLING_MOCK: "local" }, "", 0)).users).toMatchObject([
    { id: "member", plan: "pro", source: "active", aiMonth },
  ]);
});

it("reads the page, plans and month in one batch without reading attempts from later pages", async () => {
  await db.batch(Array.from({ length: 60 }, (_, i) => profile(String(i).padStart(2, "0"))));
  await addAiAttempt("visible", "00", first, 1);
  let prepared = 0;
  const batches: D1Result[][] = [];
  const observed = {
    prepare(sql: string) {
      prepared++;
      return db.prepare(sql);
    },
    async batch(input: D1PreparedStatement[]) {
      const result = await db.batch(input);
      batches.push(result);
      return result;
    },
  } as D1Database;

  async function firstPage() {
    prepared = 0;
    batches.length = 0;
    const { users, total } = await listAccounts({ DB: observed }, "", 0);
    expect(total).toBe(60);
    expect(users[0].aiMonth).toEqual({ usd: 1, reported: 1, attempts: 1 });
    expect(batches).toHaveLength(1);
    expect(prepared).toBe(2);
    expect(batches[0]).toHaveLength(2);
    expect(batches[0].reduce((total, { meta }) => total + meta.rows_written, 0)).toBe(0);
    return batches[0].reduce((total, { meta }) => total + meta.rows_read, 0);
  }

  // Keep the same next key after the last visible account for both index probes.
  await addAiAttempt("other", "59", first, 5);
  const baseline = await firstPage();
  for (let i = 0; i < 10; i++) await addAiAttempt("extra-" + i, "59", first, 5);
  expect(await firstPage()).toBe(baseline);
});

it("matches long international names contiguously even when case pairs exceed one D1 GLOB", async () => {
  const name = "Олександр Марченко Σίσυφος [*]?";
  await db.batch([
    profile("A", first, "", "Contact: " + name),
    profile("B", first, "", "Олександр Петро Марченко Σίσυφος [*]?"),
    profile("C", first, "", name.replace("[*]?", "123")),
    profile("D", first, "", "Олександр " + name.toUpperCase()),
    profile("E", first, "", "А".repeat(254)),
  ]);
  const result = await listAccounts(env, name.toLowerCase(), 0);
  expect(result.users.map(member => member.id)).toEqual(["A", "D"]);
  for (const length of [8, 9, 254]) {
    const page = await listAccounts(env, "а".repeat(length), 0);
    expect(page.users.map(member => member.id)).toEqual(["E"]);
  }
});
