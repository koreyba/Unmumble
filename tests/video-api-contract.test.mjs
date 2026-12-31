import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import test from "node:test";

const schema = await readFile(new URL("../db/schema.ts", import.meta.url), "utf8");
const migrations = await readdir(new URL("../drizzle/", import.meta.url));

async function readMigration(prefix) {
  const name = migrations.find(candidate => candidate.startsWith(prefix));
  assert.ok(name, `Missing migration ${prefix}`);
  return readFile(new URL(`../drizzle/${name}`, import.meta.url), "utf8");
}

test("saved-video schema indexes history by account and YouTube ID", () => {
  assert.match(schema, /export const savedVideos/);
  assert.match(schema, /youtubeVideoId: text\("youtube_video_id"\)/);
  assert.match(schema, /restoreQuery: text\("restore_query"\)/);
  assert.match(schema, /language: text\("language"\)/);
  assert.match(schema, /accent: text\("accent"\)/);
  assert.match(schema, /uniqueIndex\("idx_saved_videos_user_youtube"\)/);
  assert.match(schema, /index\("idx_saved_videos_user_updated"\)/);
});

test("saved-video migration adds language and accent", async () => {
  const migration = await readMigration("0010_");
  assert.match(migration, /ALTER TABLE [`]saved_videos[`] ADD [`]language[`]/);
  assert.match(migration, /ALTER TABLE [`]saved_videos[`] ADD [`]accent[`]/);
});

test("saved-video schema and migration add resume metadata", async () => {
  const migration = await readMigration("0011_");
  assert.match(schema, /resumeSeconds: real\("resume_seconds"\)\.notNull\(\)\.default\(0\)/);
  assert.match(schema, /resumeCaptionId: text\("resume_caption_id"\)\.notNull\(\)\.default\(""\)/);
  assert.match(schema, /resumeCaptionText: text\("resume_caption_text"\)\.notNull\(\)\.default\(""\)/);
  assert.match(schema, /progressUpdatedAt: text\("progress_updated_at"\)/);
  assert.match(migration, /ALTER TABLE [`]saved_videos[`] ADD [`]resume_seconds[`] real DEFAULT 0 NOT NULL/);
  assert.match(migration, /ALTER TABLE [`]saved_videos[`] ADD [`]progress_updated_at[`] text/);
});

test("saved-video schema and migration default the restore query to empty", async () => {
  const migration = await readMigration("0014_");
  assert.match(schema, /restoreQuery: text\("restore_query"\)\.notNull\(\)\.default\(""\)/);
  assert.match(migration, /ALTER TABLE [`]saved_videos[`] ADD [`]restore_query[`] text DEFAULT '' NOT NULL/);
});

test("saved-video schema and migration default an unmeasured restore anchor to -1", async () => {
  const migration = await readMigration("0015_");
  assert.match(schema, /restoreAnchorSeconds: real\("restore_anchor_seconds"\)\.notNull\(\)\.default\(-1\)/);
  assert.match(migration, /ALTER TABLE [`]saved_videos[`] ADD [`]restore_anchor_seconds[`] real DEFAULT -1 NOT NULL/);
});
