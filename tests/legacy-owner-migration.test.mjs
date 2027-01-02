import assert from "node:assert/strict";
import { dirname, join } from "node:path";
import { readFileSync } from "node:fs";
import test from "node:test";
import { migratedSqlite, SQLiteD1Database } from "./helpers/sqlite-d1.mjs";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const LEGACY_EMAIL = "koreybadenis@gmail.com";
const LEGACY_ID = `legacy:${LEGACY_EMAIL}`;
const CURRENT_USER = {
  subject: "access-user",
  email: LEGACY_EMAIL,
  name: "Legacy owner",
};

function createFixture(t) {
  const sqlite = migratedSqlite(t);
  sqlite.exec(`
    UPDATE users
    SET email = '${LEGACY_EMAIL}', display_name = 'Legacy owner',
      created_at = '2026-08-23T10:00:00.000Z',
      updated_at = '2026-08-23T10:00:00.000Z'
    WHERE id = '${LEGACY_ID}';

    INSERT INTO phrases (
      id, text, pattern, translation, context, source_type, owner_id, status,
      created_at, updated_at
    ) VALUES (
      'legacy-phrase', 'break even', 'break even', 'окупаться', '', 'custom',
      '${LEGACY_ID}', 'pick', '2026-08-23T10:00:00.000Z',
      '2026-08-23T10:00:00.000Z'
    );

    INSERT INTO phrase_progress (user_id, phrase_id, status, created_at, updated_at)
    VALUES ('${LEGACY_ID}', 'legacy-phrase', 'learning_now',
      '2026-08-23T10:00:00.000Z', '2026-08-23T10:00:00.000Z');

    INSERT INTO phrase_examples (
      id, user_id, phrase_id, provider, external_id, query, caption, accent,
      metadata, created_at
    ) VALUES (
      'legacy-example', '${LEGACY_ID}', 'legacy-phrase', 'youglish', 'video-1',
      'break even', 'We broke even.', 'us', '{}', '2026-08-23T10:00:00.000Z'
    );

    INSERT INTO saved_videos (
      id, user_id, youtube_video_id, origin_phrase_id, origin_query, restore_query,
      restore_anchor_seconds, origin_caption, language, accent, created_at, updated_at
    ) VALUES (
      'legacy-video', '${LEGACY_ID}', 'abcdefghijk', 'legacy-phrase', 'break even',
      'break even', 4.5, 'We broke even.', 'english', 'us',
      '2026-08-23T10:00:00.000Z', '2026-08-23T10:00:00.000Z'
    );

    INSERT INTO integration_secrets (
      id, user_id, provider, ciphertext, iv, encryption_version, created_at, updated_at
    ) VALUES (
      'legacy-secret', '${LEGACY_ID}', 'deepl', 'ciphertext', 'iv', 2,
      '2026-08-23T10:00:00.000Z', '2026-08-23T10:00:00.000Z'
    );
  `);
  const database = new SQLiteD1Database(sqlite, { faults: true, metrics: true });
  globalThis.__legacyOwnerMigrationDatabase = database;
  return { database, sqlite };
}

async function compileAuth() {
  const result = await build({
    absWorkingDir: root,
    bundle: true,
    entryPoints: ["lib/auth.ts"],
    format: "esm",
    platform: "node",
    target: "node24",
    write: false,
    plugins: [{
      name: "legacy-owner-migration-test-boundary",
      setup(esbuild) {
        esbuild.onResolve({ filter: /^@\/db$/ }, (args) => ({
          path: args.path,
          namespace: "legacy-owner-migration-test",
        }));
        esbuild.onLoad({ filter: /.*/, namespace: "legacy-owner-migration-test" }, () => ({
          contents: `
            export function getD1() {
              return globalThis.__legacyOwnerMigrationDatabase;
            }
          `,
          loader: "ts",
        }));
      },
    }],
  });
  const source = result.outputFiles[0].text;
  return import(`data:text/javascript;base64,${Buffer.from(source).toString("base64")}`);
}

const auth = await compileAuth();

test("ordinary ensureUser stays a single-statement upsert and leaves legacy data untouched", async (t) => {
  const { database, sqlite } = createFixture(t);

  await auth.ensureUser(CURRENT_USER);

  assert.equal(database.metrics.statementCount, 1);
  assert.equal(
    sqlite.prepare("SELECT owner_id FROM phrases WHERE id = 'legacy-phrase'").get().owner_id,
    LEGACY_ID,
  );
  assert.ok(sqlite.prepare("SELECT id FROM users WHERE id = ?").get(LEGACY_ID));
});

test("the explicit legacy-owner migration moves all legacy data once and is idempotent", async (t) => {
  const { database, sqlite } = createFixture(t);
  await auth.ensureUser(CURRENT_USER);

  assert.equal(await auth.migrateLegacyOwnerData(CURRENT_USER), true);
  assert.equal(database.metrics.statementCount, 12);
  assert.equal(sqlite.prepare("SELECT owner_id FROM phrases WHERE id = 'legacy-phrase'").get().owner_id, CURRENT_USER.subject);
  assert.equal(sqlite.prepare("SELECT user_id FROM phrase_progress WHERE phrase_id = 'legacy-phrase'").get().user_id, CURRENT_USER.subject);
  assert.equal(sqlite.prepare("SELECT user_id FROM phrase_examples WHERE id = 'migrated-legacy-example'").get().user_id, CURRENT_USER.subject);
  assert.equal(sqlite.prepare("SELECT user_id FROM saved_videos WHERE id = 'migrated-legacy-video'").get().user_id, CURRENT_USER.subject);
  assert.equal(sqlite.prepare("SELECT user_id FROM integration_secrets WHERE id = 'migrated-legacy-secret'").get().user_id, CURRENT_USER.subject);
  assert.equal(sqlite.prepare("SELECT COUNT(*) AS count FROM users WHERE id = ?").get(LEGACY_ID).count, 0);

  assert.equal(await auth.migrateLegacyOwnerData(CURRENT_USER), false);
  assert.equal(database.metrics.statementCount, 13);
  assert.equal(sqlite.prepare("SELECT COUNT(*) AS count FROM phrase_examples").get().count, 1);
  assert.equal(sqlite.prepare("SELECT COUNT(*) AS count FROM saved_videos").get().count, 1);
  assert.equal(sqlite.prepare("SELECT COUNT(*) AS count FROM integration_secrets").get().count, 1);
});

test("a failed explicit migration rolls back without deleting legacy data", async (t) => {
  const { database, sqlite } = createFixture(t);
  await auth.ensureUser(CURRENT_USER);
  database.faults.failAtBatchIndex(5, "Simulated legacy migration batch failure.");

  await assert.rejects(
    auth.migrateLegacyOwnerData(CURRENT_USER),
    /Simulated legacy migration batch failure/u,
  );

  assert.ok(sqlite.prepare("SELECT id FROM users WHERE id = ?").get(LEGACY_ID));
  assert.equal(sqlite.prepare("SELECT owner_id FROM phrases WHERE id = 'legacy-phrase'").get().owner_id, LEGACY_ID);
  assert.equal(sqlite.prepare("SELECT user_id FROM phrase_progress WHERE phrase_id = 'legacy-phrase'").get().user_id, LEGACY_ID);
  assert.equal(sqlite.prepare("SELECT user_id FROM phrase_examples WHERE id = 'legacy-example'").get().user_id, LEGACY_ID);
  assert.equal(sqlite.prepare("SELECT user_id FROM saved_videos WHERE id = 'legacy-video'").get().user_id, LEGACY_ID);
  assert.equal(sqlite.prepare("SELECT user_id FROM integration_secrets WHERE id = 'legacy-secret'").get().user_id, LEGACY_ID);
});

test("session lifecycle invokes migration before exposing a session, while AI routes do not", () => {
  const worker = readFileSync(join(root, "worker/index.ts"), "utf8");
  const messagesRoute = readFileSync(
    join(root, "app/api/ai/chats/[chatId]/messages/route.ts"),
    "utf8",
  );

  assert.match(worker, /import \{ ensureUser, migrateLegacyOwnerData \} from "@\/lib\/auth"/u);
  assert.match(
    worker,
    /await ensureUser\(identity, browserNative\(request.headers.get\("Accept-Language"\) \?\? "", study\)\);[\s\S]*?await migrateLegacyOwnerData\(identity\);[\s\S]*?await issueAppSession/u,
  );
  assert.match(
    worker,
    /pathname === "\/api\/session"[\s\S]*?resolveAppSession\(request, sessionStore\)[\s\S]*?migrateLegacyOwnerData\(identity\)[\s\S]*?optionalSessionResponse/u,
  );
  assert.doesNotMatch(messagesRoute, /migrateLegacyOwnerData/u);
});
