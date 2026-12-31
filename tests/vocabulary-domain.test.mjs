import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";

const repositoryModule = await import("../lib/vocabulary/repository.ts").catch(() => ({}));
const contractsModule = await import("../lib/vocabulary/contracts.ts").catch(() => ({}));
const practiceReaderModule = await import("../lib/vocabulary/practice-reader.ts").catch(() => ({}));

test("vocabulary persistence is a reusable domain boundary, not an AI-chat repository concern", async () => {
  assert.equal(typeof repositoryModule.createVocabularyRepository, "function");
  assert.equal(typeof repositoryModule.VocabularyRepositoryError, "function");

  const domain = new URL("../lib/vocabulary/", import.meta.url);
  const readers = ["card-projection.ts", "saved-entries.ts", "saved-meanings.ts", "saved-pages.ts"];
  for (const name of ["repository.ts", "repository-commands.ts", "repository-validation.ts", ...readers]) {
    const source = await readFile(new URL(name, domain), "utf8");
    assert.doesNotMatch(source, /lib\/ai-chat|\.\.\/ai-chat|ai_chats|ai_chat_messages|OpenRouter|streamText/, name);
    if (readers.includes(name)) assert.doesNotMatch(source, /\b(?:INSERT|UPDATE|DELETE)\b/iu, name);
  }
});

test("vocabulary target keys match SQLite NOCASE instead of overclaiming Unicode folding", () => {
  assert.equal(typeof contractsModule.normalizeVocabularyTarget, "function");
  assert.equal(contractsModule.normalizeVocabularyTarget("  Break   Even  "), "break even");
  assert.equal(contractsModule.normalizeVocabularyTarget("Ｐｏｌｉｓｈ"), "Ｐｏｌｉｓｈ");
  assert.notEqual(
    contractsModule.normalizeVocabularyTarget("Ｐｏｌｉｓｈ"),
    contractsModule.normalizeVocabularyTarget("Polish"),
  );
  assert.equal(contractsModule.normalizeVocabularyTarget("СЛОВО"), "СЛОВО");
  assert.equal(contractsModule.normalizeVocabularyTarget("слово"), "слово");
  assert.notEqual(
    contractsModule.normalizeVocabularyTarget("СЛОВО"),
    contractsModule.normalizeVocabularyTarget("слово"),
  );
});

test("vocabulary search includes matching IDs and translations beyond the personal meaning limit", async (t) => {
  const sqlite = new DatabaseSync(":memory:");
  t.after(() => sqlite.close());
  const migrations = new URL("../drizzle/", import.meta.url);
  for (const file of (await readdir(migrations)).filter((name) => /^\d{4}_.+\.sql$/u.test(name)).sort()) {
    sqlite.exec(await readFile(new URL(file, migrations), "utf8"));
  }
  sqlite.exec(`
    INSERT INTO users (id, email, display_name, created_at, updated_at)
    VALUES ('learner', 'a@example.com', 'A', 'now', 'now');
    INSERT INTO phrases (id, text, pattern, source_type, created_at, updated_at)
    VALUES ('share', 'share', '', 'preset', 'now', 'now');
    INSERT INTO phrase_progress (user_id, phrase_id, status, created_at, updated_at)
    VALUES ('learner', 'share', 'to_learn', 'now', 'now');
  `);
  const insert = sqlite.prepare(`
    INSERT INTO phrase_meanings
      (id, user_id, phrase_id, translation, normalized_translation, context, created_at, updated_at)
    VALUES (?, 'learner', 'share', ?, ?, 'example', 'now', 'now')
  `);
  for (let i = 1; i <= 49; i++) {
    const text = `доля 50x ${i}`;
    insert.run(String(i).padStart(2, "0"), text, text);
  }
  insert.run("50", "доля 50%_год роста", "доля 50%_год роста");
  insert.run("51", "доля 50%_год", "доля 50%_год");
  const repo = repositoryModule.createVocabularyRepository({
    prepare(sql) {
      const statement = sqlite.prepare(sql);
      return { bind: (...args) => ({ all: () => ({ results: statement.all(...args) }) }) };
    },
  });

  for (const query of ["доля 50%_год", "ДОЛЯ 50%_ГОД"]) {
    const { entries: [entry] } = await repo.searchPage("learner", { query });
    assert.equal(entry.meaningCount, 51);
    assert.equal(entry.meanings.length, 7);
    assert.deepEqual(entry.meanings[0], {
      id: "51", source: "personal", translation: "доля 50%_год", context: "example",
    });
  }
  const { entries: [partial] } = await repo.searchPage("learner", { query: "50%_" });
  assert.deepEqual(partial.meanings.map(({ id }) => id), ["50", "51", "01", "02", "03", "04", "05"]);
  const [recent] = await repo.listRecent("learner");
  assert.deepEqual(recent.meanings.map(({ id }) => id), ["01", "02", "03", "04", "05", "06", "07"]);
});

test("AI chat delegates saved-target resolution and practice projection to a read-only vocabulary boundary", async () => {
  assert.equal(typeof practiceReaderModule.createVocabularyPracticeReader, "function");
  assert.equal(typeof practiceReaderModule.VocabularyPracticeReaderError, "function");

  const chatRepositorySource = await readFile(
    new URL("../lib/ai-chat/repository.ts", import.meta.url),
    "utf8",
  );
  assert.match(chatRepositorySource, /\.\.\/vocabulary\/practice-reader\.ts/u);
  assert.doesNotMatch(chatRepositorySource, /\b(?:FROM|JOIN)\s+(?:phrases|phrase_meanings)\b/iu);

  const practiceReaderSource = await readFile(
    new URL("../lib/vocabulary/practice-reader.ts", import.meta.url),
    "utf8",
  );
  assert.doesNotMatch(practiceReaderSource, /\b(?:INSERT|UPDATE|DELETE)\b/iu);
});
