/// <reference types="@cloudflare/vitest-plugin/types" />
import { env } from "cloudflare:workers";
import { applyD1Migrations, type D1Migration } from "cloudflare:test";
import { afterEach, beforeAll, beforeEach, vi } from "vitest";
import { db, resetReviewCards } from "./spaced-repetition/fixtures";

// Keep one Worker entry point and one migration pass. Select any scenario with -t.
import "./spaced-repetition/fsrs";
import "./spaced-repetition/validation";
import "./spaced-repetition/first-review";
import "./spaced-repetition/recording";
import "./spaced-repetition/concurrency";
import "./spaced-repetition/query-plan";
import "./spaced-repetition/candidates";
import "./spaced-repetition/calendar";
import "./spaced-repetition/upcoming";
import "./spaced-repetition/history";
import "./spaced-repetition/mcp-validation";
import "./spaced-repetition/rollback";
import "./spaced-repetition/integrity";
import "./spaced-repetition/board";
import "./spaced-repetition/undo";
import "./spaced-repetition/auto-learned";

beforeAll(async () => {
  await applyD1Migrations(db, (env as Env & { TEST_MIGRATIONS: D1Migration[] }).TEST_MIGRATIONS);
});

beforeEach(async () => {
  // MCP tools use the server clock even when the underlying query accepts an explicit date.
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-12-23T07:00:00.000Z"));
  await resetReviewCards();
});

afterEach(() => {
  vi.useRealTimers();
});
