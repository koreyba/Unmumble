import { defineConfig } from "@playwright/test";

// These tests need the real Worker and split production assets. The Vite
// development server serves different module URLs and its own error overlay.
const baseURL = "http://127.0.0.1:4191";
export default defineConfig({
  testDir: "tests/preview",
  use: { baseURL, locale: "en-US" },
  webServer: {
    command: "wrangler dev --local --config wrangler.preview.jsonc --port 4191 --log-level error",
    url: baseURL,
    timeout: 45_000,
  },
});
