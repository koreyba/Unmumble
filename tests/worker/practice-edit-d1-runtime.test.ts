/// <reference types="@cloudflare/vitest-plugin/types" />

import { env } from "cloudflare:workers";
import { applyD1Migrations, type D1Migration } from "cloudflare:test";
import { expect, it } from "vitest";
import { editPracticePhrase, readPracticePhrase } from "../../lib/vocabulary/edit-practice-phrase";
import { createVocabularyRepository } from "../../lib/vocabulary/repository";

it("D1 saves the personal copy and meaning together and ignores stale edits", async () => {
  const { DB: db, TEST_MIGRATIONS } = env as unknown as { DB: D1Database; TEST_MIGRATIONS: D1Migration[] };
  await applyD1Migrations(db, TEST_MIGRATIONS);
  const user = "practice-test";
  const now = new Date().toISOString();
  await db.prepare("INSERT INTO users (id, email, display_name, created_at, updated_at) VALUES (?, ?, ?, ?, ?)")
    .bind(user, "practice@example.com", "Practice", now, now).run();
  const preset = await db.prepare("SELECT id FROM phrases WHERE source_type = 'preset' AND learning_language = 'en' LIMIT 1").first<string>("id");
  await db.prepare("INSERT INTO phrase_progress (user_id, phrase_id, status, created_at, updated_at) VALUES (?, ?, ?, ?, ?)")
    .bind(user, preset, "to_learn", now, now).run();

  const repository = createVocabularyRepository(db);
  const original = await readPracticePhrase(db, user, preset!);
  const edit = { text: "My own version", translation: "Моя версия" };
  const id = await editPracticePhrase(db, user, original!, edit);
  expect(id).toBeTruthy();
  expect(id).not.toBe(preset);
  const copy = await readPracticePhrase(db, user, id!);
  expect(await repository.getEntry(user, id!)).toMatchObject({
    sourceType: "custom", status: "to_learn", text: edit.text,
    meanings: [{ source: "personal", translation: edit.translation }],
  });
  const corrected = { text: "My new version", translation: "Моя новая версия" };
  expect(await editPracticePhrase(db, user, copy!, corrected)).toBe(id);
  expect(await editPracticePhrase(db, user, copy!, { ...edit, translation: "Старая версия" })).toBeNull();
  expect(await repository.getEntry(user, id!)).toMatchObject({
    text: corrected.text, meanings: [{ translation: corrected.translation }], updatedAt: now,
  });

  const current = await readPracticePhrase(db, user, id!);
  expect(await editPracticePhrase(db, user, current!, { text: corrected.text, translation: "" })).toBe(id);
  const cleared = await readPracticePhrase(db, user, id!);
  expect(cleared).toMatchObject({ translation: "", practice_meaning_id: "" });
  expect(await repository.getEntry(user, id!)).toMatchObject({ meanings: [], updatedAt: now });
  expect(await editPracticePhrase(db, user, cleared!, corrected)).toBe(id);
  expect(await readPracticePhrase(db, user, id!)).toMatchObject(corrected);
});
