import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { migratedSqlite } from "./helpers/sqlite-d1.mjs";
import { applyMigrations } from "./helpers/migrations.mjs";

const sourceConfig = JSON.parse(
  await readFile(new URL("../wrangler.jsonc", import.meta.url), "utf8"),
);
const previewConfig = JSON.parse(
  await readFile(new URL("../wrangler.preview.jsonc", import.meta.url), "utf8"),
);
const productionConfig = JSON.parse(
  await readFile(
    new URL("../wrangler.production.jsonc", import.meta.url),
    "utf8",
  ),
);
const packageConfig = JSON.parse(
  await readFile(new URL("../package.json", import.meta.url), "utf8"),
);
const PREVIEW_WORKER_ACCESS_AUD =
  "85d7b3fcc999788239cf6f922a2bcf6b63be99dd2e05df2af5e66e7645bea1a4";
const LOGIN_ACCESS_AUD =
  "9b29b79b8bca8308e4933c030f464d5a1da798497182652fe75a1fd304975a29";
const AI_CHAT_MODEL = "deepseek/deepseek-v4.1-flash-1214";

test("Unmumble environments have explicit Worker and D1 names", () => {
  assert.equal(sourceConfig.name, "unmumble-prod");
  assert.equal(sourceConfig.env?.preview?.name, "unmumble-preview");
  assert.equal(previewConfig.name, "unmumble-preview");
  assert.equal(
    previewConfig.d1_databases[0].database_name,
    "unmumble-preview-db",
  );
  assert.equal(
    previewConfig.d1_databases[0].database_id,
    "0d361b44-60ef-4c5b-b2ea-fe9d4d5020f1",
  );
  assert.equal(productionConfig.name, "unmumble-prod");
  assert.equal(
    productionConfig.d1_databases[0].database_name,
    "unmumble-prod-db",
  );
  assert.equal(
    productionConfig.d1_databases[0].database_id,
    "9e187b50-9012-45d9-aeec-40a573e59d79",
  );
});

test("both Worker targets pin one subscription owner and keep billing disabled by default", () => {
  for (const [source, target] of [[sourceConfig, productionConfig], [sourceConfig.env.preview, previewConfig]]) {
    assert.match(target.vars.BILLING_ADMIN_ID_SHA256, /^[0-9a-f]{64}$/);
    assert.equal(source.vars.BILLING_ADMIN_ID_SHA256, target.vars.BILLING_ADMIN_ID_SHA256);
    for (const { vars } of [source, target]) {
      assert.equal(vars.BILLING_ADMIN_ID, undefined);
      assert.equal(vars.BILLING_MOCK, undefined);
      assert.equal(vars.BILLING_MODE ?? "off", "off");
      assert.equal(vars.BILLING_DEFAULT_PLAN ?? "free", target === previewConfig ? "pro" : "free");
      assert.equal(vars.BILLING_UI ?? "off", target === previewConfig ? "on" : "off");
    }
  }
});

test("branch previews apply preview D1 migrations before uploading a version", () => {
  const result = spawnSync(
    process.execPath,
    ["scripts/deploy-worker.mjs", "branch-preview"],
    {
      cwd: new URL("..", import.meta.url),
      encoding: "utf8",
      env: {
        ...process.env,
        WORKERS_CI_BRANCH: "feature/regular-preview",
        WRANGLER_BIN: new URL(
          "fixtures/capture-args.mjs",
          import.meta.url,
        ).pathname,
      },
    },
  );

  assert.equal(result.status, 0, `${result.stdout}\n${result.stderr}`);
  const invocations = result.stdout.trim().split("\n").map((line) => JSON.parse(line));
  const probe = invocations.shift();
  assert.deepEqual(probe.slice(0, 5), ["d1", "execute", "unmumble-preview-db", "--remote", "--config"]);
  assert.equal(probe[5], invocations[0][6]);
  assert.deepEqual(invocations[0].slice(0, 4), [
    "d1",
    "migrations",
    "apply",
    "unmumble-preview-db",
  ]);
  assert.deepEqual(invocations[0].slice(4, 6), ["--remote", "--config"]);
  assert.match(invocations[0][6], /wrangler\.preview\.jsonc$/);
  assert.deepEqual(invocations[1].slice(0, 2), ["versions", "upload"]);
  assert.equal(invocations[1][2], "--config");
  assert.match(invocations[1][3], /wrangler\.preview\.jsonc$/);
});

test("language preview migrates only its isolated DB and binds it to the uploaded version", () => {
  const result = spawnSync(process.execPath, ["scripts/deploy-worker.mjs", "branch-preview"], {
    cwd: new URL("..", import.meta.url), encoding: "utf8",
    env: {
      ...process.env, WORKERS_CI_BRANCH: "feat/learning-languages",
      WRANGLER_BIN: new URL("fixtures/capture-preview.mjs", import.meta.url).pathname,
    },
  });
  assert.equal(result.status, 0, result.stderr);
  const [migrate, upload] = result.stdout.trim().split("\n").map(line => JSON.parse(line));
  assert.deepEqual(migrate.args.slice(0, 4), ["d1", "migrations", "apply", "unmumble-pr-learning-languages"]);
  assert.deepEqual(upload.args.slice(0, 2), ["versions", "upload"]);
  assert.deepEqual(migrate.db, upload.db);
  assert.equal(upload.db.database_name, "unmumble-pr-learning-languages");
  assert.ok(upload.db.database_id);
  for (const other of [previewConfig, productionConfig]) {
    assert.notEqual(upload.db.database_id, other.d1_databases[0].database_id);
  }
});

test("named preview deploys apply preview D1 migrations before promotion", () => {
  const result = spawnSync(
    process.execPath,
    ["scripts/deploy-worker.mjs", "preview"],
    {
      cwd: new URL("..", import.meta.url),
      encoding: "utf8",
      env: {
        ...process.env,
        WORKERS_CI_BRANCH: "feature/regular-preview",
        WRANGLER_BIN: new URL(
          "fixtures/capture-args.mjs",
          import.meta.url,
        ).pathname,
      },
    },
  );

  assert.equal(result.status, 0, `${result.stdout}\n${result.stderr}`);
  const invocations = result.stdout.trim().split("\n").map((line) => JSON.parse(line));
  const probe = invocations.shift();
  assert.deepEqual(probe.slice(0, 5), ["d1", "execute", "unmumble-preview-db", "--remote", "--config"]);
  assert.equal(probe[5], invocations[0][6]);
  assert.deepEqual(invocations[0].slice(0, 4), [
    "d1",
    "migrations",
    "apply",
    "unmumble-preview-db",
  ]);
  assert.deepEqual(invocations[1].slice(0, 1), ["deploy"]);
});

test("older shared previews cannot trigger the breaking course migration", t => {
  for (const target of ["preview", "branch-preview"]) {
    const result = spawnSync(process.execPath, ["scripts/deploy-worker.mjs", target], {
      cwd: new URL("..", import.meta.url), encoding: "utf8",
      env: {
        ...process.env, WORKERS_CI_BRANCH: "feature/regular-preview", PREVIEW_BEFORE_0050: "1",
        WRANGLER_BIN: new URL("fixtures/fail-preview-migration.mjs", import.meta.url).pathname,
      },
    });
    assert.equal(result.status, 1);
    assert.match(result.stderr, /cannot verify migration 0050/);
    const args = JSON.parse(result.stdout.trim()); // Only the read-only check ran.
    assert.deepEqual(args.slice(0, 4), ["d1", "execute", "unmumble-preview-db", "--remote"]);
    const probe = args[args.indexOf("--command") + 1];
    const db = migratedSqlite(t, { through: 49 });
    assert.throws(() => db.prepare(probe), /no such column: learning_language/);
    applyMigrations(db, { after: 49, through: 50 });
    assert.deepEqual(db.prepare(probe).all(), []);
  }
});

test("a failed preview migration blocks the version upload", () => {
  const result = spawnSync(
    process.execPath,
    ["scripts/deploy-worker.mjs", "branch-preview"],
    {
      cwd: new URL("..", import.meta.url),
      encoding: "utf8",
      env: {
        ...process.env,
        WORKERS_CI_BRANCH: "feature/regular-preview",
        WRANGLER_BIN: new URL(
          "fixtures/fail-preview-migration.mjs",
          import.meta.url,
        ).pathname,
      },
    },
  );

  assert.equal(result.status, 23, `${result.stdout}\n${result.stderr}`);
  const invocations = result.stdout.trim().split("\n").map((line) => JSON.parse(line));
  assert.equal(invocations.length, 2, "version upload must not run after a failed migration");
  assert.deepEqual(invocations[1].slice(0, 3), ["d1", "migrations", "apply"]);
});

test("Workers Builds has an explicit branch-preview command", () => {
  assert.equal(
    packageConfig.scripts["deploy:branch-preview"],
    "node scripts/deploy-worker.mjs branch-preview",
  );
});

test("preview URLs stay enabled through Wrangler deployments", () => {
  assert.equal(previewConfig.preview_urls, true);
});

test("production routes the Unmumble domain to the Unmumble Worker", () => {
  assert.deepEqual(productionConfig.routes, [
    { pattern: "unmumble.online", custom_domain: true },
  ]);
});

test("preview accepts its Access application without widening production", () => {
  const previewAudiences = previewConfig.vars.ACCESS_AUD.split(",");
  const sourcePreviewAudiences = sourceConfig.env.preview.vars.ACCESS_AUD.split(",");
  const productionAudiences = productionConfig.vars.ACCESS_AUD.split(",");
  const sourceProductionAudiences = sourceConfig.vars.ACCESS_AUD.split(",");

  assert.deepEqual(previewAudiences, [PREVIEW_WORKER_ACCESS_AUD]);
  assert.deepEqual(sourcePreviewAudiences, [PREVIEW_WORKER_ACCESS_AUD]);
  assert.deepEqual(productionAudiences, [LOGIN_ACCESS_AUD]);
  assert.deepEqual(sourceProductionAudiences, [LOGIN_ACCESS_AUD]);
  assert.ok(!previewAudiences.includes(LOGIN_ACCESS_AUD));
  assert.ok(!productionAudiences.includes(PREVIEW_WORKER_ACCESS_AUD));
});

test("AI generation, feedback and speech models have isolated rate limits", () => {
  const expectedLimits = [
    {
      name: "AI_CHAT_USER_RATE_LIMITER",
      namespace_id: "310001",
      simple: { limit: 10, period: 60 },
    },
    {
      name: "AI_CHAT_EDGE_AGGREGATE_RATE_LIMITER",
      namespace_id: "310002",
      simple: { limit: 100, period: 60 },
    },
    {
      name: "FEEDBACK_CLIENT_RATE_LIMITER",
      namespace_id: "310003",
      simple: { limit: 5, period: 60 },
    },
    {
      name: "FEEDBACK_EDGE_AGGREGATE_RATE_LIMITER",
      namespace_id: "310004",
      simple: { limit: 50, period: 60 },
    },
    {
      name: "SPEECH_MODEL_RATE_LIMITER",
      namespace_id: "310005",
      simple: { limit: 360, period: 60 },
    },
  ];
  const expectedPreviewLimits = expectedLimits.map((binding, index) => ({
    ...binding,
    namespace_id: String(311001 + index),
  }));

  assert.deepEqual(sourceConfig.ratelimits, expectedLimits);
  assert.deepEqual(productionConfig.ratelimits, expectedLimits);
  assert.deepEqual(sourceConfig.env.preview.ratelimits, expectedPreviewLimits);
  assert.deepEqual(previewConfig.ratelimits, expectedPreviewLimits);
  assert.equal(new Set([
    ...expectedLimits,
    ...expectedPreviewLimits,
  ].map((binding) => binding.namespace_id)).size, 10);
});

test("AI generation uses the code-owned concrete OpenRouter model in every environment", () => {
  assert.equal(sourceConfig.vars.OPENROUTER_MODEL, AI_CHAT_MODEL);
  assert.equal(sourceConfig.env.preview.vars.OPENROUTER_MODEL, AI_CHAT_MODEL);
  assert.equal(previewConfig.vars.OPENROUTER_MODEL, AI_CHAT_MODEL);
  assert.equal(productionConfig.vars.OPENROUTER_MODEL, AI_CHAT_MODEL);
  assert.equal(AI_CHAT_MODEL.startsWith("@preset/"), false);
});

test("all environments use local TinyASR with the hosted speech binding disabled", () => {
  for (const config of [sourceConfig, sourceConfig.env.preview, previewConfig, productionConfig]) {
    assert.equal(config.ai, undefined);
    assert.equal(config.vars.DICTATION_PROVIDER, "tinyasr");
    assert.equal(config.vars.DICTATION_MODEL, "tinyasr-v10");
  }
});

test("preview and production persist sampled Worker logs and traces", () => {
  const productionObservability = {
    enabled: true,
    logs: { enabled: true, head_sampling_rate: 1 },
    traces: { enabled: true, head_sampling_rate: 0.1 },
  };
  const previewObservability = {
    enabled: true,
    logs: { enabled: true, head_sampling_rate: 1 },
    traces: { enabled: true, head_sampling_rate: 1 },
  };

  assert.deepEqual(sourceConfig.observability, productionObservability);
  assert.deepEqual(productionConfig.observability, productionObservability);
  assert.deepEqual(sourceConfig.env.preview.observability, previewObservability);
  assert.deepEqual(previewConfig.observability, previewObservability);
});

test("production deploy is opt-in", () => {
  const result = spawnSync(
    process.execPath,
    ["scripts/deploy-worker.mjs", "production"],
    {
      cwd: new URL("..", import.meta.url),
      encoding: "utf8",
      env: {
        ...process.env,
        ALLOW_PRODUCTION_DEPLOY: "",
        WRANGLER_BIN: "/path/that/does/not/exist",
      },
    },
  );

  assert.notEqual(result.status, 0);
  assert.match(
    `${result.stdout}\n${result.stderr}`,
    /ALLOW_PRODUCTION_DEPLOY=1/,
  );
  assert.equal(productionConfig.name, "unmumble-prod");
});


test("model storage is bound in both environments with distinct quotas", () => {
  for (const [config, stage] of [
    [productionConfig, "production"], [sourceConfig, "production"],
    [previewConfig, "preview"], [sourceConfig.env.preview, "preview"],
  ]) {
    assert.equal(config.vars.SPEECH_MODEL_STAGE, stage);
    assert.deepEqual(config.r2_buckets, [
      { binding: "SPEECH_MODELS", bucket_name: "unmumble-speech-models" },
    ]);
  }
});
