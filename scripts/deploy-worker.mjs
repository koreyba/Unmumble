import { spawnSync } from "node:child_process";
import { access, readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import path from "node:path";

const repositoryRoot = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "..",
);

const deployments = {
  "branch-preview": {
    applyMigrations: true,
    configFile: "wrangler.preview.jsonc",
    workerName: "unmumble-preview",
    wranglerCommand: ["versions", "upload"],
  },
  preview: {
    applyMigrations: true,
    configFile: "wrangler.preview.jsonc",
    workerName: "unmumble-preview",
    wranglerCommand: ["deploy"],
  },
  production: {
    configFile: "wrangler.production.jsonc",
    workerName: "unmumble-prod",
    wranglerCommand: ["deploy"],
  },
};

function fail(message) {
  console.error(`Deploy blocked: ${message}`);
  process.exit(1);
}

const target = process.argv[2];
const extraArgs = process.argv.slice(3);
const deployment = deployments[target];

if (!deployment) {
  fail("target must be exactly branch-preview, preview or production");
}

if (
  extraArgs.some((argument) =>
    ["--config", "-c", "--env", "-e", "--name"].some(
      (flag) => argument === flag || argument.startsWith(`${flag}=`),
    ),
  )
) {
  fail("--config, --env and --name cannot override the selected target");
}

if (target === "production" && process.env.ALLOW_PRODUCTION_DEPLOY !== "1") {
  fail("production requires ALLOW_PRODUCTION_DEPLOY=1");
}

const configPath = path.join(repositoryRoot, deployment.configFile);
const config = JSON.parse(await readFile(configPath, "utf8"));

if (config.name !== deployment.workerName) {
  fail(
    `${deployment.configFile} must target ${deployment.workerName}, got ${config.name ?? "<missing>"}`,
  );
}

for (const artifact of ["dist/server/index.js", "dist/client/trainer.html"]) {
  try {
    await access(path.join(repositoryRoot, artifact));
  } catch {
    fail(`missing build artifact ${artifact}; build before deploying`);
  }
}

const wranglerBinary =
  process.env.WRANGLER_BIN ?? path.join(repositoryRoot, "node_modules/.bin/wrangler");

const databaseName = config.d1_databases?.find(({ binding }) => binding === "DB")?.database_name;
if (!databaseName) fail(`${deployment.configFile} must define the DB migration target`);
const database = [databaseName, "--remote", "--config", configPath];

// Require the final index, not just the column added in 0051. Never run
// the key change automatically on a shared DB serving older Workers.
{
  const probe = "SELECT learning_language FROM progress_settings INDEXED BY idx_progress_settings_members WHERE league_alias IS NOT NULL LIMIT 0";
  const check = spawnSync(wranglerBinary, ["d1", "execute", ...database, "--command", probe],
    { cwd: repositoryRoot, stdio: "inherit" });
  if (check.status !== 0) {
    fail(`cannot verify migration 0052 on ${databaseName}. See docs/ai/deployment/2027-01-02-learning-languages.md`);
  }
}

if (deployment.applyMigrations) {
  const migrationResult = spawnSync(
    wranglerBinary,
    ["d1", "migrations", "apply", ...database],
    {
      cwd: repositoryRoot,
      env: process.env,
      stdio: "inherit",
    },
  );
  if (migrationResult.error) {
    fail(`migration failed to start: ${migrationResult.error.message}`);
  }
  if (migrationResult.status !== 0) {
    process.exit(migrationResult.status ?? 1);
  }
}

if (target === "production") {
  const prepare = spawnSync(process.execPath, ["mobile/scripts/prepare-release.mjs"], {
    cwd: repositoryRoot, stdio: "inherit",
  });
  if (prepare.status !== 0) fail("mobile release preparation failed");
}

const result = spawnSync(
  wranglerBinary,
  [...deployment.wranglerCommand, "--config", configPath, ...extraArgs],
  {
    cwd: repositoryRoot,
    env: process.env,
    stdio: "inherit",
  },
);

if (result.error) {
  console.error(`Deploy failed to start: ${result.error.message}`);
  process.exit(1);
}

process.exitCode = result.status ?? 1;
