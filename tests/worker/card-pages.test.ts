/// <reference types="@cloudflare/vitest-plugin/types" />
import { applyD1Migrations, type D1Migration } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { beforeAll, expect, it } from "vitest";
import { cardPageRows } from "@/lib/agent-tools/card-page-query";
import { readCardPage } from "@/lib/agent-tools/cards";

const db = env.DB;
const user = "card-reader";
const first = "2026-03-01T10:00:00.000Z";
const sameInstant = "2026-03-01 10:00:00";
const second = "2026-03-02T10:00:00.000Z";
const third = "2026-03-03T10:00:00.000Z";
type Options = Parameters<typeof readCardPage>[2];

beforeAll(async () => {
  await applyD1Migrations(db, (env as Env & { TEST_MIGRATIONS: D1Migration[] }).TEST_MIGRATIONS);
  await db.prepare("INSERT INTO users (id,created_at,updated_at) VALUES (?,0,0),('other',0,0)").bind(user).run();
  const phrase = db.prepare(`
    INSERT INTO phrases (id,text,pattern,translation,context,source_type,owner_id,created_at,updated_at)
    VALUES (?,?,'',?,?,?,?,0,0)
  `);
  const progress = db.prepare(`
    INSERT INTO phrase_progress (user_id,phrase_id,status,created_at,updated_at,practice_meaning_id)
    VALUES (?,?,?,?,?,?)
  `);
  await db.batch([
    phrase.bind("page-a", "Secret", "bank", "hidden", "custom", user),
    phrase.bind("page-b", "River", "legacy", "", "preset", null),
    phrase.bind("page-c", "Bank", "savings", "", "preset", null),
    phrase.bind("page-d", "Payment", "bank transfer", "", "custom", user),
    phrase.bind("page-e", "Deposit", "", "", "preset", null),
    phrase.bind("page-f", "Unused", "bank", "", "preset", null),
    phrase.bind("page-g", "Private", "bank", "", "custom", "other"),
    progress.bind(user, "page-a", "learned", first, third, ""),
    progress.bind(user, "page-b", "learnt", sameInstant, second, "selected"),
    progress.bind(user, "page-c", "learning_now", second, first, null),
    progress.bind(user, "page-d", "learning_now", second, sameInstant, null),
    progress.bind(user, "page-e", "to_learn", third, third, null),
    progress.bind(user, "page-f", "pick", third, third, null),
    progress.bind(user, "page-g", "to_learn", third, third, null),
    progress.bind("other", "page-f", "learnt", third, third, null),
    db.prepare(`
      INSERT INTO phrase_meanings (id,user_id,phrase_id,translation,normalized_translation,context,created_at,updated_at)
      VALUES ('prior',?,'page-b','unselected','unselected','',0,0),
             ('selected',?,'page-b','Bank','bank','on the river',1,1),
             ('not-mine','other','page-b','foreign','foreign','',0,0)
    `).bind(user, user),
    db.prepare(`
      INSERT INTO catalog_phrase_analysis (phrase_id,kind,rank,pattern,ipa,search_query,active) VALUES
        ('page-b','atom',1,'other','','river',1),
        ('page-c','atom',2,'inactive','','bank',0),
        ('page-e','atom',3,'bank account','','deposit',1)
    `),
    db.prepare(`
      INSERT INTO phrase_mechanisms (phrase_id,mechanism,display_order)
      VALUES ('page-b','elision',0),('page-c','elision',0),('page-e','elision',0)
    `),
  ]);
});

async function pages(options: Options, ids: string) {
  const limit = 2;
  const expected = [...ids].map(id => "page-" + id);
  const all = [];
  let cursor: Options["cursor"];
  do {
    const page = await readCardPage(db, user, { ...options, limit, cursor });
    expect(page.entries.map(row => row.phraseId)).toEqual(expected.slice(all.length, all.length + limit));
    all.push(...page.entries);
    expect(page.hasMore).toBe(all.length < expected.length);
    cursor = page.nextCursor ?? undefined;
    if (page.hasMore) {
      const last = page.entries.at(-1)!;
      expect(cursor).toMatchObject({ phraseId: last.phraseId, addedAt: last.addedAt });
      expect(cursor?.updatedAt).toBe(options.sort ? last.updatedAt : undefined);
      expect(cursor?.query).toBe(options.query);
      if (!options.query) expect(cursor).not.toHaveProperty("rank");
    } else {
      expect(page.nextCursor).toBeNull();
    }
  } while (cursor);
  expect(all).toHaveLength(expected.length);
  return all;
}

it("orders by added date by default and breaks timestamp ties by phrase ID", async () => {
  const cards = await pages({}, "edcba");
  expect(cards.at(-1)).toMatchObject({ category: "learned", activeMeaningId: null, translation: "", context: "" });
  expect(cards.at(-2)).toMatchObject({ category: "learned", activeMeaningId: "selected", translation: "Bank" });
});

it("uses the updated date and matching ID direction for both explicit sorts", async () => {
  await pages({ sort: "added_asc" }, "cdbae");
  await pages({ sort: "added_desc" }, "eabdc");
});

it("applies category, source, mechanism and half-open time filters before counting a page", async () => {
  await pages({ category: "learned" }, "ba");
  await pages({ category: "learning" }, "dc");
  await pages({ category: "to_learn" }, "e");
  await pages({ sourceType: "custom" }, "da");
  await pages({ sourceType: "catalog" }, "ecb");
  await pages({ mechanism: "elision" }, "eb");
  await pages({ updatedFrom: second }, "eba");
  await pages({ updatedBefore: second }, "dc");
  await pages({ updatedFrom: second, updatedBefore: third, mechanism: "elision", sourceType: "catalog" }, "b");
});

it("ranks exact text then selected meanings before partial hits across pages, without hidden matches", async () => {
  await pages({ query: "bank" }, "cbed");
  await pages({ query: "bank", sort: "added_asc" }, "cbde");
  await pages({ query: "bank", mechanism: "elision" }, "be");
  for (const query of ["hidden", "foreign", "unselected", "inactive"]) await pages({ query }, "");
});

it("limits personal meaning reads to the requested page and its lookahead row", async () => {
  const subject = "page-cost";
  const count = 256;
  await db.prepare("INSERT INTO users (id,created_at,updated_at) VALUES (?,0,0)").bind(subject).run();
  await db.prepare(`
    WITH RECURSIVE seq(n) AS (SELECT 1 UNION ALL SELECT n + 1 FROM seq WHERE n < ?)
    INSERT INTO phrases (id,text,pattern,source_type,owner_id,created_at,updated_at)
    SELECT 'cost-' || n, 'cost ' || n, '', 'custom', ?, 0, 0 FROM seq
  `).bind(count, subject).run();
  await db.prepare(`
    INSERT INTO phrase_progress (user_id,phrase_id,status,created_at,updated_at)
    SELECT owner_id,id,'to_learn',?,? FROM phrases WHERE owner_id = ?
  `).bind(first, first, subject).run();

  const read = () => cardPageRows(db, subject, { limit: 5 });
  const empty = await read();
  const inserted = await db.prepare(`
    INSERT INTO phrase_meanings (id,user_id,phrase_id,translation,normalized_translation,created_at,updated_at)
    SELECT id,owner_id,id,'saved','saved',0,0 FROM phrases WHERE owner_id = ?
  `).bind(subject).run();
  expect(inserted.meta.changes).toBe(count);
  const filled = await read();
  expect(filled.results).toHaveLength(6);
  expect(filled.results.every(row => row.translation === "saved")).toBe(true);
  // Compare with the same progress scan so the check tolerates changes in the
  // query planner but catches a lookup of all 256 new meanings before LIMIT.
  expect(empty.meta.rows_read).toBeGreaterThan(0);
  expect(filled.meta.rows_read - empty.meta.rows_read).toBeLessThan(count);
});
