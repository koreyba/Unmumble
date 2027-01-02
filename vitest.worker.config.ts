import { join } from "node:path";
import { cloudflareTest, readD1Migrations } from "@cloudflare/vitest-plugin";
import { defineConfig } from "vitest/config";

export default defineConfig({
  resolve: { alias: { "@": import.meta.dirname } },
  plugins: [
    cloudflareTest(async () => ({
      miniflare: {
        compatibilityDate: "2026-08-23",
        compatibilityFlags: ["nodejs_compat", "global_fetch_strictly_public"],
        kvNamespaces: ["OAUTH_KV"],
        r2Buckets: ["SPEECH_MODELS"],
        d1Databases: ["DB"],
        bindings: {
          STUDY_DE: "all",
          TEST_MIGRATIONS: await readD1Migrations(join(import.meta.dirname, "drizzle")),
        },
      },
    })),
  ],
  test: {
    include: ["tests/worker/**/*.test.ts"],
  },
});
