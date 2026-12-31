import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";

const eslintConfig = defineConfig([
  ...nextVitals,
  ...nextTs,
  // Override default ignores of eslint-config-next.
  globalIgnores([
    // Default ignores of eslint-config-next:
    ".next/**",
    "out/**",
    "output/**",
    "outputs/**",
    "build/**",
    "mobile/{www,android,ios,release}/**",
    "public/trainer-core.js",
    "dist/**",
    ".wrangler/**",
    ".sites-runtime/**",
    ".worktrees/**",
    "playwright-report/**",
    "test-results/**",
    ".qodana*/**",
    "graphify-out/**",
    ".agents/vendor/**",
    "worker-configuration.d.ts",
    "next-env.d.ts",
  ]),
]);

export default eslintConfig;
