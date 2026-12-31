import { expect, test } from "@playwright/test";

for (const width of [1280, 390]) {
  test("Trainer reload shows the current layout before player scripts arrive at " + width + "px", async ({ page }) => {
    await page.setViewportSize({ width, height: 820 });
    await page.route("https://youglish.com/**", route => route.abort());
    await page.goto("/trainer?phrase=tell+me");
    await expect(page.locator("#viewerPhrase")).toHaveText("tell me");

    const gate = Promise.withResolvers<void>();
    const script = "**/trainer-core.js*";
    await page.route(script, async route => {
      await gate.promise;
      await route.continue();
    });
    try {
      // Keep the first player script pending while the browser paints the HTML and CSS.
      await Promise.all([page.waitForRequest(script), page.reload({ waitUntil: "commit" })]);
      await expect(page.locator("#playerControls")).toBeVisible();
      await expect(page.locator("#practiceSettings #sourceSwitch")).toBeAttached();
      await expect(page.locator("#sourceSwitch")).toBeHidden();
      await expect(page.locator(".caption-label, .learning-workspace.ui-card, .media-panel.ui-card")).toHaveCount(0);
      await expect(page.locator("html")).toHaveAttribute("data-practice-view", "focus");
      await expect(page.locator("#loginLink")).toBeHidden();
      await expect(page.locator("#practiceSettingsButton")).toBeVisible();
      await expect(page.locator("#playerControls > #playPauseBtn")).toBeVisible();
      await expect(page.locator("#backBtn")).toHaveAccessibleName("Back");
      await expect(page.locator("#slowPlaybackBtn")).toHaveText("1×", { useInnerText: true });
      const toolbar = await page.locator("#playerControls > button:visible").evaluateAll(buttons =>
        buttons.map(button => button.getBoundingClientRect()).map(rect => rect.y + rect.height / 2),
      );
      expect(new Set(toolbar).size).toBe(1);
      const media = await page.locator(".media-panel").boundingBox();
      expect(media!.y).toBeGreaterThan(toolbar[0]);
      await expect(page.locator(".site-primary-links")).toBeVisible();
      expect(await page.locator(".site-brand").isVisible()).toBe(width > 760);
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
    } finally {
      gate.resolve();
    }
    await expect(page.locator("#viewerPhrase")).toHaveText("tell me");
    await page.locator("#practiceSettingsButton").click();
    await expect(page.locator("#sourceSwitch")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.locator("#sourceSwitch")).toBeHidden();
  });
}
