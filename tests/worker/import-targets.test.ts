/// <reference types="@cloudflare/vitest-plugin/types" />
import { env } from "cloudflare:workers";
import { applyD1Migrations, type D1Migration } from "cloudflare:test";
import { beforeAll, expect, it } from "vitest";
import { getImportTargets } from "../../lib/vocabulary/import-targets";

beforeAll(async () => {
  await applyD1Migrations(env.DB, (env as Env & { TEST_MIGRATIONS: D1Migration[] }).TEST_MIGRATIONS);
  await env.DB.prepare(`
    INSERT INTO users (id, created_at, updated_at) VALUES ('alice', 0, 0), ('bob', 0, 0)
  `).run();
});

it("prefers active cards over unused matches and hides private phrases", async () => {
  await env.DB.prepare(`
    INSERT INTO phrases (id, text, pattern, source_type, owner_id, translation, created_at, updated_at)
    VALUES ('catalog', 'Import target', '', 'preset', NULL, 'shared', 0, 0),
           ('personal', 'IMPORT TARGET', '', 'custom', 'alice', '  ', 0, 0),
           ('private', 'Private target', '', 'custom', 'alice', 'secret', 0, 0)
  `).run();
  await env.DB.prepare(`
    INSERT INTO phrase_progress (user_id, phrase_id, status, practice_meaning_id, created_at, updated_at)
    VALUES ('alice', 'catalog', 'learnt', NULL, 0, 0), ('alice', 'personal', 'pick', '', 0, 0)
  `).run();

  const alice = await getImportTargets(env.DB, "alice", ["  Import   TARGET ", "missing target"]);
  expect([...alice.keys()]).toEqual(["import target"]);
  expect(alice.get("import target")).toMatchObject([{ id: "catalog", cleared: false, translation: "shared" }]);
  const bob = await getImportTargets(env.DB, "bob", ["Import target", "Private target"]);
  expect([...bob.keys()]).toEqual(["import target"]);
  expect(bob.get("import target")).toMatchObject([{ id: "catalog", cleared: false, translation: "shared", context: "" }]);
});

it("reads the selected translation even beyond a page of legacy meanings and honors manual clears", async () => {
  await env.DB.prepare(`
    INSERT INTO phrases (id, text, pattern, source_type, translation, context, created_at, updated_at)
    VALUES ('shared', 'Shared target', '', 'preset', 'legacy', 'legacy context', 0, 0)
  `).run();
  await env.DB.prepare(`
    INSERT INTO phrase_progress (user_id, phrase_id, practice_meaning_id, created_at, updated_at)
    VALUES ('alice', 'shared', 'word 50', 0, 0), ('bob', 'shared', '', 0, 0)
  `).run();
  const personal = Array.from({ length: 51 }, (_, i) => ({
    translation: "word " + String(i).padStart(2, "0"), context: "example " + i,
  }));
  const insert = env.DB.prepare(`
    INSERT INTO phrase_meanings (id, user_id, phrase_id, translation, normalized_translation, context, created_at, updated_at)
    VALUES (?, ?, 'shared', ?, ?, ?, 0, 0)
  `);
  await env.DB.batch([
    ...personal.map(({ translation, context }) => insert.bind(translation, "alice", translation, translation, context)),
    insert.bind("blank", "alice", "  ", "", "ignored"),
    insert.bind("other", "bob", "secret", "secret", "private"),
  ]);

  const targets = await getImportTargets(env.DB, "alice", ["Shared target", "shared TARGET"]);
  expect(targets.get("shared target")).toMatchObject([{ id: "shared", cleared: false, ...personal[50] }]);
  const bob = await getImportTargets(env.DB, "bob", ["shared target"]);
  expect(bob.get("shared target")).toMatchObject([{ id: "shared", cleared: true, translation: "" }]);
});

it("handles an entire 100-text import in D1", async () => {
  const texts = Array.from({ length: 100 }, (_, i) => "bulk target " + i);
  const insert = env.DB.prepare(`
    INSERT INTO phrases (id, text, pattern, source_type, owner_id, created_at, updated_at)
    VALUES (?, ?, '', 'custom', 'alice', 0, 0)
  `);
  await env.DB.batch(texts.map(text => insert.bind(text, text)));
  const targets = await getImportTargets(env.DB, "alice", texts);
  expect(texts.map(text => targets.get(text)?.[0].id)).toEqual(texts);
});
