import { defineConfig } from "@playwright/test";

// These tests need the real Worker and split production assets. The Vite
// development server serves different module URLs and its own error overlay.
const baseURL = "http://127.0.0.1:4191";
export default defineConfig({
  testDir: "tests/preview",
  use: { baseURL, locale: "en-US" },
  webServer: {
    command: "node scripts/prepare-tinyasr.mjs --preview && wrangler dev --local --persist-to ./outputs/preview-bindings --config wrangler.preview.jsonc --port 4191 --log-level error",
    url: baseURL,
    timeout: 150_000,
  },
});
