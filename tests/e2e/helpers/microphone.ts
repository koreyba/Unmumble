import { expect, type Page } from "@playwright/test";

export async function expectReleased(page: Page) {
  await expect.poll(() => page.evaluate(() =>
    (window as Window & { testStream?: MediaStream }).testStream?.active)).toBe(false);
}
