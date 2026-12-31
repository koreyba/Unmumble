import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");

class SQLiteD1Statement {
  constructor(database, sql, bindings = []) {
    this.database = database;
    this.sql = sql;
    this.bindings = bindings;
  }

  bind(...bindings) {
    return new SQLiteD1Statement(this.database, this.sql, bindings);
  }

  execute() {
    const statement = this.database.prepare(this.sql);
    if (/^\s*(?:SELECT|WITH|PRAGMA)\b/iu.test(this.sql)) {
      return { results: statement.all(...this.bindings), success: true, meta: {} };
    }
    const result = statement.run(...this.bindings);
    return {
      results: [],
      success: true,
      meta: { changes: Number(result.changes) },
    };
  }

  async all() {
    return this.execute();
  }

  async first() {
    return this.database.prepare(this.sql).get(...this.bindings) || null;
  }

  async run() {
    return this.execute();
  }
}

class SQLiteD1Database {
  constructor(database) {
    this.database = database;
    this.failAtBatchIndex = null;
  }

  prepare(sql) {
    return new SQLiteD1Statement(this.database, sql);
  }

  async batch(statements) {
    this.database.exec("BEGIN IMMEDIATE");
    try {
      const results = statements.map((statement, index) => {
        if (index === this.failAtBatchIndex) {
          throw new Error("Simulated D1 batch failure.");
        }
        return statement.execute();
      });
      this.database.exec("COMMIT");
      return results;
    } catch (error) {
      this.database.exec("ROLLBACK");
      throw error;
    }
  }
}

function createFixture() {
  const sqlite = new DatabaseSync(":memory:");
  sqlite.exec("PRAGMA foreign_keys = ON");
  for (const migration of readdirSync(join(root, "drizzle"))
    .filter((name) => /^\d{4}_.+\.sql$/u.test(name))
    .sort()) {
    sqlite.exec(readFileSync(join(root, "drizzle", migration), "utf8"));
  }
  sqlite.exec(`
    INSERT INTO users (id, email, display_name, created_at, updated_at) VALUES
      ('user-a', 'a@example.com', 'A', '2026-08-29T10:00:00.000Z', '2026-08-29T10:00:00.000Z'),
      ('user-b', 'b@example.com', 'B', '2026-08-29T10:00:00.000Z', '2026-08-29T10:00:00.000Z');
  `);
  const database = new SQLiteD1Database(sqlite);
  globalThis.__phrasesRouteDatabase = database;
  globalThis.__phrasesRouteUser = {
    subject: "user-a",
    email: "a@example.com",
    name: "A",
  };
  globalThis.__phrasesRouteTranslationCalls = 0;
  globalThis.__phrasesRouteTranslations = [];
  return { database, sqlite };
}

function seedPhrase(sqlite, {
  id,
  text,
  translation = "",
  context = "",
  sourceType = "preset",
  ownerId = null,
}) {
  sqlite.prepare(`
    INSERT INTO phrases (
      id, text, pattern, ipa, translation, context, source_type, catalog_order,
      owner_id, status, created_at, updated_at
    ) VALUES (?, ?, ?, '', ?, ?, ?, NULL, ?, 'pick', ?, ?)
  `).run(
    id,
    text,
    text,
    translation,
    context,
    sourceType,
    ownerId,
    "2026-08-29T10:00:00.000Z",
    "2026-08-29T10:00:00.000Z",
  );
}

function seedProgress(sqlite, userId, phraseId, status) {
  sqlite.prepare(`
    INSERT INTO phrase_progress (user_id, phrase_id, status, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?)
  `).run(
    userId,
    phraseId,
    status,
    "2026-08-29T10:00:00.000Z",
    "2026-08-29T10:00:00.000Z",
  );
}

function seedMeaning(sqlite, {
  id,
  userId,
  phraseId,
  translation,
  context = "",
  createdAt = "2026-08-29T10:00:00.000Z",
}) {
  sqlite.prepare(`
    INSERT INTO phrase_meanings (
      id, user_id, phrase_id, translation, normalized_translation, context,
      created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    id,
    userId,
    phraseId,
    translation,
    translation.normalize("NFKC").trim().replace(/\s+/gu, " ").toLowerCase(),
    context,
    createdAt,
    createdAt,
  );
}

async function compileRoute(entry = "app/api/phrases/route.ts") {
  const result = await build({
    absWorkingDir: root,
    bundle: true,
    entryPoints: [entry],
    format: "esm",
    platform: "node",
    target: "node24",
    write: false,
    plugins: [{
      name: "phrases-route-test-boundaries",
      setup(esbuild) {
        const mocks = new Map([
          ["@/db", `
            export function getD1() {
              return globalThis.__phrasesRouteDatabase;
            }
          `],
          ["@/lib/auth", `
            export const LEGACY_OWNER_EMAIL = "legacy@example.com";
            export async function getCurrentUser() {
              return globalThis.__phrasesRouteUser;
            }
            export function unauthorizedResponse() {
              return Response.json({ error: "unauthorized" }, { status: 401 });
            }
          `],
          ["@/lib/deepl", `
            export class DeepLError extends Error {
              constructor(code, message) {
                super(message);
                this.code = code;
              }
            }
            export async function translateEnglishToNativeLanguage(texts) {
              globalThis.__phrasesRouteTranslationCalls += 1;
              const translations = globalThis.__phrasesRouteTranslations;
              return texts.map((text, index) => translations[index] || ("translated:" + text));
            }
          `],
        ]);
        esbuild.onResolve({ filter: /^@\/(db|lib\/auth|lib\/deepl)$/ }, (args) => ({
          path: args.path,
          namespace: "phrases-route-test",
        }));
        esbuild.onLoad({ filter: /.*/, namespace: "phrases-route-test" }, (args) => ({
          contents: mocks.get(args.path),
          loader: "ts",
        }));
      },
    }],
  });
  const source = result.outputFiles[0].text;
  return import(`data:text/javascript;base64,${Buffer.from(source).toString("base64")}`);
}

const route = await compileRoute();
const { backfillTranslations } = await compileRoute("worker/schedule-backfill.ts");

test("GET uses the current user's first personal meaning for an untranslated preset", async () => {
  const { sqlite } = createFixture();
  seedPhrase(sqlite, { id: "preset-run", text: "run" });
  seedPhrase(sqlite, {
    id: "private-b",
    text: "private phrase",
    sourceType: "custom",
    ownerId: "user-b",
  });
  seedProgress(sqlite, "user-a", "preset-run", "learning_now");
  seedProgress(sqlite, "user-b", "preset-run", "to_learn");
  seedProgress(sqlite, "user-b", "private-b", "to_learn");
  seedMeaning(sqlite, {
    id: "meaning-a",
    userId: "user-a",
    phraseId: "preset-run",
    translation: "управлять",
    context: "run a company",
  });
  seedMeaning(sqlite, {
    id: "meaning-b",
    userId: "user-b",
    phraseId: "preset-run",
    translation: "бегать",
    context: "run every morning",
  });

  const response = await route.GET(new Request("http://local.test/api/phrases"));
  assert.equal(response.status, 200);
  const payload = await response.json();
  const phrase = payload.phrases.find((item) => item.id === "preset-run");
  assert.deepEqual({
    translation: phrase.translation,
    context: phrase.context,
    status: phrase.status,
  }, {
    translation: "управлять",
    context: "run a company",
    status: "learning_now",
  });
  assert.equal(payload.phrases.some((item) => item.id === "private-b"), false);
});

test("Practice reloads the time the current user moved a phrase, even for an old catalog entry", async () => {
  const { sqlite } = createFixture();
  seedPhrase(sqlite, { id: "preset-run", text: "run", translation: "бежать" });
  seedProgress(sqlite, "user-a", "preset-run", "learning_now");
  seedProgress(sqlite, "user-b", "preset-run", "learnt");
  const url = "http://local.test/api/phrases";
  const response = await route.PATCH(new Request(url, {
    method: "PATCH",
    body: JSON.stringify({ id: "preset-run", status: "learnt" }),
  }));
  assert.equal(response.status, 200);
  const moved = await response.json();
  const { phrases } = await (await route.GET(new Request(url))).json();
  const phrase = phrases.find((item) => item.id === "preset-run");
  assert.equal(phrase.updated_at, moved.updated_at);
  assert.equal(phrase.created_at, "2026-08-29T10:00:00.000Z");
});

test("POST reuses a personal fallback, preserves status, and does not create retry duplicates", async () => {
  const { sqlite } = createFixture();
  seedPhrase(sqlite, { id: "preset-run", text: "run" });
  seedProgress(sqlite, "user-a", "preset-run", "learnt");
  seedMeaning(sqlite, {
    id: "meaning-a",
    userId: "user-a",
    phraseId: "preset-run",
    translation: "управлять",
    context: "run a company",
  });
  globalThis.__phrasesRouteTranslations = ["запустить"];

  const response = await route.POST(new Request("http://local.test/api/phrases", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ text: "RUN" }),
  }));
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json().then(({ id, status, translation, context, created }) => ({
    id,
    status,
    translation,
    context,
    created,
  })), {
    id: "preset-run",
    status: "learnt",
    translation: "управлять",
    context: "run a company",
    created: false,
  });
  assert.equal(globalThis.__phrasesRouteTranslationCalls, 0);
  assert.equal(sqlite.prepare(`
    SELECT count(*) AS count FROM phrase_meanings
    WHERE user_id = 'user-a' AND phrase_id = 'preset-run'
  `).get().count, 1);
});

test("another translation gets independent progress without changing the saved preset", async () => {
  const { sqlite } = createFixture();
  seedPhrase(sqlite, { id: "preset-run", text: "run", translation: "бежать", context: "run daily" });
  seedProgress(sqlite, "user-a", "preset-run", "learning_now");
  const save = async (translation, context) => route.POST(new Request("http://local.test/api/phrases", {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ text: "run", translation, context }),
  }));
  const first = await save("управлять, руководить", "run a company");
  assert.equal(first.status, 201);
  const card = await first.json();
  assert.notEqual(card.id, "preset-run");
  assert.equal(card.status, "to_learn");
  for (const translation of ["УПРАВЛЯТЬ", "руководить, управлять"]) {
    const response = await save(translation, "run an agency");
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { ...card, created: false });
  }
  assert.equal((await save("запускать", "run an app")).status, 201);
  assert.deepEqual({ ...sqlite.prepare(`
    SELECT translation, context, updated_at FROM phrases WHERE id = 'preset-run'
  `).get() }, { translation: "бежать", context: "run daily", updated_at: "2026-08-29T10:00:00.000Z" });
  assert.equal((await practicePhrase("preset-run")).status, "learning_now");
  assert.equal(sqlite.prepare("SELECT count(*) n FROM phrase_meanings WHERE user_id = 'user-a'").get().n, 2);
});

test("extension lookup is read-only, scoped, translation aware, and never returns the vocabulary", async () => {
  const { sqlite } = createFixture();
  const lookup = await compileRoute("app/api/phrases/lookup/route.ts");
  const query = (translation, text = "  RUN ") => lookup.POST(new Request("http://local.test/api/phrases/lookup", {
    method: "POST", body: JSON.stringify({ text, translation }),
  }));
  seedPhrase(sqlite, { id: "run", text: "run", translation: "управлять, руководить" });
  seedProgress(sqlite, "user-a", "run", "learnt");
  seedProgress(sqlite, "user-b", "run", "pick");
  const writes = sqlite.prepare("SELECT total_changes() n").get().n;
  for (const [translation, match] of [
    ["руководить", "saved"], ["руководить, управлять", "saved"], ["управлять, вести", "partial"], ["бегать", "none"],
  ]) {
    const response = await query(translation);
    assert.equal(response.status, 200);
    assert.match(response.headers.get("cache-control"), /no-store/);
    assert.deepEqual(await response.json(), { match });
  }
  for (const invalid of ["", ", ", "x".repeat(1001), 32]) assert.equal((await query(invalid)).status, 400);
  globalThis.__phrasesRouteUser.subject = "user-b";
  assert.deepEqual(await (await query("управлять")).json(), { match: "none" });
  globalThis.__phrasesRouteUser = null;
  assert.equal((await query("управлять")).status, 401);
  assert.equal(sqlite.prepare("SELECT total_changes() n").get().n, writes);
});

test("GET backfill stores a personal preset meaning and remains idempotent", async () => {
  const { sqlite } = createFixture();
  seedPhrase(sqlite, {
    id: "preset-break-even",
    text: "break even",
    context: "shared catalog context",
  });
  seedProgress(sqlite, "user-a", "preset-break-even", "to_learn");
  globalThis.__phrasesRouteTranslations = ["окупаться"];

  const firstGet = await route.GET(new Request("http://local.test/api/phrases"));
  assert.equal(firstGet.headers.get("X-Unmumble-Backfill"), "1");
  await backfillTranslations("user-a", new Request("http://local.test/api/phrases"));
  await backfillTranslations("user-a", new Request("http://local.test/api/phrases"));

  assert.deepEqual({ ...sqlite.prepare(`
    SELECT translation, context, updated_at
    FROM phrases WHERE id = 'preset-break-even'
  `).get() }, {
    translation: "",
    context: "shared catalog context",
    updated_at: "2026-08-29T10:00:00.000Z",
  });
  assert.deepEqual(sqlite.prepare(`
    SELECT user_id, translation, normalized_translation
    FROM phrase_meanings WHERE phrase_id = 'preset-break-even'
  `).all().map((row) => ({ ...row })), [{
    user_id: "user-a",
    translation: "окупаться",
    normalized_translation: "окупаться",
  }]);

  const secondGet = await route.GET(new Request("http://local.test/api/phrases"));
  const phrase = (await secondGet.json()).phrases.find((item) => item.id === "preset-break-even");
  assert.equal(secondGet.headers.get("X-Unmumble-Backfill"), null);
  assert.equal(phrase.translation, "окупаться");
});

test("POST ignores another owner's custom phrase and creates one owner-scoped entry", async () => {
  const { sqlite } = createFixture();
  seedPhrase(sqlite, {
    id: "private-b",
    text: "break even",
    translation: "чужой перевод",
    sourceType: "custom",
    ownerId: "user-b",
  });
  seedProgress(sqlite, "user-b", "private-b", "learnt");

  const first = await route.POST(new Request("http://local.test/api/phrases", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ text: "break even", translation: "окупаться" }),
  }));
  assert.equal(first.status, 201);
  const firstPayload = await first.json();
  assert.notEqual(firstPayload.id, "private-b");
  assert.equal(firstPayload.status, "to_learn");

  const retry = await route.POST(new Request("http://local.test/api/phrases", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ text: "BREAK EVEN", translation: "ОКУПАТЬСЯ" }),
  }));
  assert.equal(retry.status, 200);
  assert.equal((await retry.json()).id, firstPayload.id);
  assert.deepEqual(sqlite.prepare(`
    SELECT owner_id, count(*) AS count
    FROM phrases WHERE text = 'break even' COLLATE NOCASE
    GROUP BY owner_id ORDER BY owner_id
  `).all().map((row) => ({ ...row })), [
    { owner_id: "user-a", count: 1 },
    { owner_id: "user-b", count: 1 },
  ]);
});

test("PATCH stores blank-preset translations per user without changing shared fields", async () => {
  const { sqlite } = createFixture();
  seedPhrase(sqlite, {
    id: "preset-run",
    text: "run",
    context: "shared catalog context",
  });
  seedProgress(sqlite, "user-a", "preset-run", "learning_now");
  seedProgress(sqlite, "user-b", "preset-run", "to_learn");

  globalThis.__phrasesRouteTranslations = ["управлять"];
  const responseA = await route.PATCH(new Request("http://local.test/api/phrases", {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ id: "preset-run", status: "learnt" }),
  }));
  assert.equal(responseA.status, 200);
  assert.deepEqual(await responseA.json().then(({ status, translation }) => ({ status, translation })), {
    status: "learnt",
    translation: "управлять",
  });

  globalThis.__phrasesRouteUser = {
    subject: "user-b",
    email: "b@example.com",
    name: "B",
  };
  globalThis.__phrasesRouteTranslations = ["бегать"];
  const responseB = await route.PATCH(new Request("http://local.test/api/phrases", {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ id: "preset-run", status: "learning_now" }),
  }));
  assert.equal(responseB.status, 200);
  assert.deepEqual(await responseB.json().then(({ status, translation }) => ({ status, translation })), {
    status: "learning_now",
    translation: "бегать",
  });

  globalThis.__phrasesRouteUser = {
    subject: "user-a",
    email: "a@example.com",
    name: "A",
  };
  globalThis.__phrasesRouteTranslations = ["не использовать"];
  const retryA = await route.PATCH(new Request("http://local.test/api/phrases", {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ id: "preset-run", status: "learnt" }),
  }));
  assert.equal(retryA.status, 200);
  assert.equal((await retryA.json()).translation, "управлять");
  assert.equal(globalThis.__phrasesRouteTranslationCalls, 2);

  assert.deepEqual({ ...sqlite.prepare(`
    SELECT translation, context, updated_at FROM phrases WHERE id = 'preset-run'
  `).get() }, {
    translation: "",
    context: "shared catalog context",
    updated_at: "2026-08-29T10:00:00.000Z",
  });
  assert.deepEqual(sqlite.prepare(`
    SELECT user_id, translation, normalized_translation
    FROM phrase_meanings WHERE phrase_id = 'preset-run'
    ORDER BY user_id
  `).all().map((row) => ({ ...row })), [
    {
      user_id: "user-a",
      translation: "управлять",
      normalized_translation: "управлять",
    },
    {
      user_id: "user-b",
      translation: "бегать",
      normalized_translation: "бегать",
    },
  ]);
  assert.deepEqual(sqlite.prepare(`
    SELECT user_id, status FROM phrase_progress
    WHERE phrase_id = 'preset-run' ORDER BY user_id
  `).all().map((row) => ({ ...row })), [
    { user_id: "user-a", status: "learnt" },
    { user_id: "user-b", status: "learning_now" },
  ]);
});

test("PATCH reuses an existing personal preset meaning without losing its context", async () => {
  const { sqlite } = createFixture();
  seedPhrase(sqlite, {
    id: "preset-break-even",
    text: "break even",
    context: "shared catalog context",
  });
  seedProgress(sqlite, "user-a", "preset-break-even", "learning_now");
  seedMeaning(sqlite, {
    id: "meaning-a",
    userId: "user-a",
    phraseId: "preset-break-even",
    translation: "окупаться",
    context: "cover the costs",
  });
  globalThis.__phrasesRouteTranslations = ["не использовать"];

  const response = await route.PATCH(new Request("http://local.test/api/phrases", {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ id: "preset-break-even", status: "to_learn" }),
  }));
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json().then(({ status, translation }) => ({ status, translation })), {
    status: "to_learn",
    translation: "окупаться",
  });
  assert.equal(globalThis.__phrasesRouteTranslationCalls, 0);
  assert.deepEqual({ ...sqlite.prepare(`
    SELECT translation, context FROM phrases WHERE id = 'preset-break-even'
  `).get() }, {
    translation: "",
    context: "shared catalog context",
  });
  assert.deepEqual({ ...sqlite.prepare(`
    SELECT translation, context FROM phrase_meanings WHERE id = 'meaning-a'
  `).get() }, {
    translation: "окупаться",
    context: "cover the costs",
  });
});

test("PATCH commits preset meaning and status atomically", async () => {
  const { database, sqlite } = createFixture();
  seedPhrase(sqlite, { id: "preset-run", text: "run" });
  seedProgress(sqlite, "user-a", "preset-run", "to_learn");
  globalThis.__phrasesRouteTranslations = ["управлять"];
  database.failAtBatchIndex = 1;

  const response = await route.PATCH(new Request("http://local.test/api/phrases", {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ id: "preset-run", status: "learnt" }),
  }));

  assert.equal(response.status, 500);
  assert.equal(sqlite.prepare(`
    SELECT count(*) AS count FROM phrase_meanings
    WHERE user_id = 'user-a' AND phrase_id = 'preset-run'
  `).get().count, 0);
  assert.equal(sqlite.prepare(`
    SELECT status FROM phrase_progress
    WHERE user_id = 'user-a' AND phrase_id = 'preset-run'
  `).get().status, "to_learn");
});

test("PATCH stores an owned custom translation personally and rejects a foreign custom phrase", async () => {
  const { sqlite } = createFixture();
  seedPhrase(sqlite, {
    id: "custom-a",
    text: "break even",
    context: "owned context",
    sourceType: "custom",
    ownerId: "user-a",
  });
  seedPhrase(sqlite, {
    id: "custom-b",
    text: "run a company",
    context: "foreign context",
    sourceType: "custom",
    ownerId: "user-b",
  });
  seedProgress(sqlite, "user-a", "custom-a", "learnt");
  seedProgress(sqlite, "user-b", "custom-b", "learning_now");
  globalThis.__phrasesRouteTranslations = ["окупаться"];

  const first = await route.PATCH(new Request("http://local.test/api/phrases", {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ id: "custom-a", status: "learning_now" }),
  }));
  assert.equal(first.status, 200);
  assert.equal((await first.json()).translation, "окупаться");
  globalThis.__phrasesRouteTranslations = ["не использовать"];
  const retry = await route.PATCH(new Request("http://local.test/api/phrases", {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ id: "custom-a", status: "to_learn" }),
  }));
  assert.equal(retry.status, 200);
  assert.equal(globalThis.__phrasesRouteTranslationCalls, 1);

  const foreign = await route.PATCH(new Request("http://local.test/api/phrases", {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ id: "custom-b", status: "learnt" }),
  }));
  assert.equal(foreign.status, 404);
  assert.deepEqual(sqlite.prepare(`
    SELECT id, translation, context
    FROM phrases WHERE id IN ('custom-a', 'custom-b') ORDER BY id
  `).all().map((row) => ({ ...row })), [
    {
      id: "custom-a",
      translation: "",
      context: "owned context",
    },
    {
      id: "custom-b",
      translation: "",
      context: "foreign context",
    },
  ]);
  assert.deepEqual({ ...sqlite.prepare(`
    SELECT user_id, phrase_id, translation, context FROM phrase_meanings
    WHERE phrase_id IN ('custom-a', 'custom-b')
  `).get() }, {
    user_id: "user-a",
    phrase_id: "custom-a",
    translation: "окупаться",
    context: "owned context",
  });
  assert.deepEqual(sqlite.prepare(`
    SELECT user_id, phrase_id, status FROM phrase_progress
    WHERE phrase_id IN ('custom-a', 'custom-b') ORDER BY phrase_id
  `).all().map((row) => ({ ...row })), [
    { user_id: "user-a", phrase_id: "custom-a", status: "to_learn" },
    { user_id: "user-b", phrase_id: "custom-b", status: "learning_now" },
  ]);
});

test.after(() => {
  delete globalThis.__phrasesRouteDatabase;
  delete globalThis.__phrasesRouteUser;
  delete globalThis.__phrasesRouteTranslationCalls;
  delete globalThis.__phrasesRouteTranslations;
});

function edit(id, previous, changes) {
  return route.PUT(new Request("http://local.test/api/phrases", {
    method: "PUT",
    body: JSON.stringify({ id, previous, ...previous, ...changes }),
  }));
}

async function practicePhrase(id) {
  const list = await route.GET(new Request("http://local.test/api/phrases"));
  assert.equal(list.status, 200);
  return (await list.json()).phrases.find(item => item.id === id);
}

test("PUT corrects the displayed meaning and text without moving the phrase or rewriting other meanings", async () => {
  const { sqlite } = createFixture();
  const id = "mine";
  const previous = { text: "sleep lik a log", translation: "плохо" };
  seedPhrase(sqlite, { id, text: previous.text, ownerId: "user-a", sourceType: "custom" });
  seedProgress(sqlite, "user-a", id, "learnt");
  for (const [key, translation] of [["first", previous.translation], ["second", "крепко"]]) {
    seedMeaning(sqlite, { id: key, userId: "user-a", phraseId: id, translation, context: "last night" });
  }
  const changes = { text: "sleep like a log", translation: "Спать как сурок" };
  const response = await edit(id, previous, changes);
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { id, ...changes, context: "last night" });
  const result = await practicePhrase(id);
  assert.equal(result.text, changes.text);
  assert.equal(result.translation, changes.translation);
  assert.equal(result.context, "last night");
  assert.equal(result.updated_at, "2026-08-29T10:00:00.000Z");
  assert.equal(result.status, "learnt");
  assert.deepEqual(sqlite.prepare("SELECT normalized_translation FROM phrase_meanings WHERE phrase_id = ? ORDER BY id")
    .all(id).map(row => row.normalized_translation), ["спать как сурок", "крепко"]);
  assert.equal((await edit(id, previous, changes)).status, 409);
  assert.equal((await edit(id, changes, { translation: "КРЕПКО" })).status, 409);
});

test("PUT corrects an older custom translation without masking the context or a second meaning", async () => {
  const { sqlite } = createFixture();
  const previous = { text: "sleep in", translation: "поспать" };
  seedPhrase(sqlite, { id: "old", ...previous, ownerId: "user-a", sourceType: "custom", context: "on Sundays" });
  seedProgress(sqlite, "user-a", "old", "to_learn");
  seedMeaning(sqlite, { id: "second", userId: "user-a", phraseId: "old", translation: "проспать" });
  const response = await edit("old", previous, { translation: "поспать подольше" });
  assert.equal(response.status, 200);
  const phrase = await practicePhrase("old");
  assert.equal(phrase.translation, "поспать подольше");
  assert.equal(phrase.context, "on Sundays");
  assert.equal(sqlite.prepare("SELECT translation FROM phrase_meanings WHERE id = 'second'").get().translation, "проспать");
});

test("PUT keeps a preset translation personal and moves only this learner's links on rename", async () => {
  const { sqlite } = createFixture();
  const id = "shared";
  const previous = { text: "run daily", translation: "бегать" };
  seedPhrase(sqlite, { id, ...previous, context: "each day" });
  for (const userId of ["user-a", "user-b"]) {
    seedProgress(sqlite, userId, id, "learning_now");
    sqlite.prepare(`INSERT INTO phrase_examples (id, phrase_id, user_id, provider, external_id, query, created_at)
      VALUES (?, ?, ?, 'youglish', ?, ?, '2026-08-29T10:00:00.000Z')`).run(userId, id, userId, userId, previous.text);
  }
  const personal = { ...previous, translation: "бегать каждый день" };
  const translated = await edit(id, previous, personal);
  assert.equal(translated.status, 200);
  assert.equal((await translated.json()).id, id);
  assert.equal((await practicePhrase(id)).translation, personal.translation);
  const changes = { text: "run each morning", translation: "бегать по утрам" };
  const renamed = await edit(id, personal, changes);
  assert.equal(renamed.status, 200);
  const { id: copy } = await renamed.json();
  assert.notEqual(copy, id);
  const phrase = await practicePhrase(copy);
  assert.equal(phrase.sourceType, "custom");
  assert.equal(phrase.translation, changes.translation);
  assert.equal(phrase.context, "each day");
  assert.equal(phrase.status, "learning_now");
  assert.equal(phrase.updated_at, "2026-08-29T10:00:00.000Z");
  assert.deepEqual({ ...sqlite.prepare("SELECT text, translation FROM phrases WHERE id = ?").get(id) }, previous);
  for (const table of ["phrase_progress", "phrase_examples"]) {
    assert.deepEqual(sqlite.prepare(`SELECT phrase_id FROM ${table} WHERE phrase_id IN (?, ?) ORDER BY user_id`)
      .all(id, copy).map(row => row.phrase_id), [copy, id]);
  }
  globalThis.__phrasesRouteUser.subject = "user-b";
  assert.equal((await practicePhrase(id)).translation, previous.translation);
  assert.equal(await practicePhrase(copy), undefined);
});

test("PUT rejects invalid, inaccessible, duplicate or removed phrases and rolls back a partial edit", async () => {
  const { sqlite, database } = createFixture();
  const previous = { text: "old wording", translation: "старое" };
  seedPhrase(sqlite, { id: "shared", ...previous });
  seedProgress(sqlite, "user-a", "shared", "to_learn");
  seedPhrase(sqlite, { id: "foreign", ...previous, sourceType: "custom", ownerId: "user-b" });
  seedProgress(sqlite, "user-b", "foreign", "learnt");
  seedPhrase(sqlite, { id: "other", text: "other wording", translation: previous.translation });
  seedProgress(sqlite, "user-a", "other", "learnt");
  const changes = { text: "corrected wording", translation: "новое" };
  assert.equal((await edit("foreign", previous, changes)).status, 404);
  assert.equal((await edit("shared", previous, { text: " " })).status, 400);
  assert.equal((await edit("shared", previous, { text: "x".repeat(241) })).status, 400);
  assert.equal((await edit("shared", previous, { text: "OTHER WORDING" })).status, 409);
  database.failAtBatchIndex = 1;
  assert.equal((await edit("shared", previous, changes)).status, 500);
  assert.equal(sqlite.prepare("SELECT id FROM phrases WHERE text = ?").get(changes.text), undefined);
  assert.equal((await practicePhrase("shared")).translation, previous.translation);
  sqlite.exec("DELETE FROM phrase_progress WHERE phrase_id = 'shared'");
  assert.equal((await edit("shared", previous, changes)).status, 404);
});

test("clearing a translation survives backfill, re-adding the same text and moving queues", async () => {
  const { sqlite } = createFixture();
  const url = "http://local.test/api/phrases";
  const previous = { text: "awe", translation: "трепет" };
  seedPhrase(sqlite, { id: "awe", text: previous.text, sourceType: "custom", ownerId: "user-a" });
  seedProgress(sqlite, "user-a", "awe", "learning_now");
  seedMeaning(sqlite, { id: "primary", userId: "user-a", phraseId: "awe", translation: previous.translation, context: "in awe" });
  const result = await edit("awe", previous, { translation: "   " });
  assert.equal(result.status, 200);
  assert.deepEqual(await result.json(), { id: "awe", text: "awe", translation: "", context: "" });
  const cleared = await route.GET(new Request(url));
  assert.equal(cleared.headers.get("X-Unmumble-Backfill"), null);
  assert.equal((await cleared.json()).phrases.find(item => item.id === "awe").translation, "");
  await backfillTranslations("user-a", new Request(url));
  const move = await route.PATCH(new Request(url, {
    method: "PATCH", body: JSON.stringify({ id: "awe", status: "learnt" }),
  }));
  assert.equal((await move.json()).translation, "");
  const again = await route.POST(new Request(url, { method: "POST", body: JSON.stringify({ text: "awe" }) }));
  assert.equal((await again.json()).translation, "");
  assert.equal(globalThis.__phrasesRouteTranslationCalls, 0);
  assert.equal((await practicePhrase("awe")).status, "learnt");
  assert.equal(sqlite.prepare("SELECT COUNT(*) AS n FROM phrase_meanings WHERE phrase_id = 'awe'").get().n, 0);
  assert.equal((await edit("awe", previous, { translation: "stale" })).status, 409);
  assert.equal((await edit("awe", { text: "awe", translation: "" }, { translation: "благоговение" })).status, 200);
  assert.equal((await practicePhrase("awe")).translation, "благоговение");
});

test("clearing a shared translation is personal, and replacing it leaves other meanings intact", async () => {
  const { sqlite } = createFixture();
  const original = { text: "sense of wonder", translation: "чувство удивления" };
  seedPhrase(sqlite, { id: "wonder", ...original, context: "a shared example" });
  for (const user of ["user-a", "user-b"]) seedProgress(sqlite, user, "wonder", "to_learn");
  const blank = { ...original, translation: "" };
  const cleared = await edit("wonder", original, blank);
  assert.equal(cleared.status, 200);
  assert.equal((await cleared.json()).context, "a shared example");
  assert.equal((await practicePhrase("wonder")).translation, "");
  globalThis.__phrasesRouteUser.subject = "user-b";
  assert.equal((await practicePhrase("wonder")).translation, original.translation);
  globalThis.__phrasesRouteUser.subject = "user-a";
  seedMeaning(sqlite, { id: "extra", userId: "user-a", phraseId: "wonder", translation: "другой смысл" });
  assert.equal((await edit("wonder", blank, { translation: "восхищение" })).status, 200);
  assert.equal((await practicePhrase("wonder")).translation, "восхищение");
  const updated = await edit("wonder", { ...original, translation: "восхищение" }, { text: "full of wonder", translation: "" });
  assert.equal(updated.status, 200);
  const { id, context } = await updated.json();
  assert.equal(context, "");
  assert.equal((await practicePhrase(id)).translation, "");
  assert.deepEqual(sqlite.prepare("SELECT translation FROM phrase_meanings WHERE phrase_id = ?").all(id)
    .map(row => row.translation), ["другой смысл"]);
  assert.equal(sqlite.prepare("SELECT translation FROM phrases WHERE id = 'wonder'").get().translation, original.translation);
});

test("PATCH accepts a valid past updated_at when reordering across time buckets without translating", async () => {
  const { sqlite } = createFixture();
  seedPhrase(sqlite, { id: "preset-run", text: "run" });
  seedProgress(sqlite, "user-a", "preset-run", "learning_now");
  const url = "http://local.test/api/phrases";
  const movedAt = "2026-08-01T12:00:00.000Z";

  const ok = await route.PATCH(new Request(url, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ id: "preset-run", status: "learning_now", updated_at: movedAt }),
  }));
  assert.equal(ok.status, 200);
  assert.equal((await ok.json()).updated_at, movedAt);
  assert.equal(globalThis.__phrasesRouteTranslationCalls, 0);
  assert.equal((await practicePhrase("preset-run")).updated_at, movedAt);

  for (const invalid of ["not-a-date", "2099-01-01T00:00:00.000Z", 12345]) {
    const bad = await route.PATCH(new Request(url, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id: "preset-run", status: "learning_now", updated_at: invalid }),
    }));
    assert.equal(bad.status, 400);
  }
});

test("PATCH supports atomic batch reorders within the same queue without translating", async () => {
  const { sqlite } = createFixture();
  seedPhrase(sqlite, { id: "p1", text: "first phrase", sourceType: "custom", ownerId: "user-a" });
  seedPhrase(sqlite, { id: "p2", text: "second phrase", sourceType: "custom", ownerId: "user-a" });
  seedProgress(sqlite, "user-a", "p1", "to_learn");
  seedProgress(sqlite, "user-a", "p2", "to_learn");
  const url = "http://local.test/api/phrases";

  const ok = await route.PATCH(new Request(url, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      reorders: [
        { id: "p2", status: "to_learn", updated_at: "2026-08-05T12:00:00.000Z" },
        { id: "p1", status: "to_learn", updated_at: "2026-08-04T12:00:00.000Z" },
      ],
    }),
  }));
  assert.equal(ok.status, 200);
  assert.equal(globalThis.__phrasesRouteTranslationCalls, 0);
  assert.equal((await practicePhrase("p2")).updated_at, "2026-08-05T12:00:00.000Z");
  assert.equal((await practicePhrase("p1")).updated_at, "2026-08-04T12:00:00.000Z");

  // Rejects mismatched status or empty batch.
  assert.equal((await route.PATCH(new Request(url, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ reorders: [] }),
  }))).status, 400);
  assert.equal((await route.PATCH(new Request(url, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ reorders: [{ id: "p1", status: "learnt", updated_at: "2026-08-05T12:00:00.000Z" }] }),
  }))).status, 404);
});

test("reactivating a preset cannot silently duplicate a personal card", async () => {
  const { sqlite } = createFixture();
  seedPhrase(sqlite, { id: "inactive", text: "same word", translation: "A, B" });
  seedPhrase(sqlite, { id: "own", text: "Same Word", translation: "b,a", sourceType: "custom", ownerId: "user-a" });
  seedProgress(sqlite, "user-a", "own", "learnt");
  const response = await route.PATCH(new Request("http://local.test/api/phrases", {
    method: "PATCH", body: JSON.stringify({ id: "inactive", status: "to_learn" }),
  }));
  assert.equal(response.status, 409);
  assert.equal((await practicePhrase("inactive")).status, "pick");
  assert.equal((await practicePhrase("own")).status, "learnt");
});
