import { defineConfig } from "@playwright/test";
import preview from "./playwright.preview.config";

export default defineConfig({
  ...preview,
  testDir: "mobile/tests",
  testMatch: "pages.spec.ts",
  use: { ...preview.use, isMobile: true, hasTouch: true, serviceWorkers: "block" },
});
