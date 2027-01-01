/// <reference types="@cloudflare/vitest-plugin/types" />
import { applyD1Migrations, type D1Migration } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { beforeAll } from "vitest";

export function setupD1() {
  // Cold CI workers can spend over 10s applying the full migration history.
  // Give only schema setup extra time, keeping seeding and test deadlines intact.
  beforeAll(async () => {
    await applyD1Migrations(env.DB, (env as Env & { TEST_MIGRATIONS: D1Migration[] }).TEST_MIGRATIONS);
  }, 45_000);
}
