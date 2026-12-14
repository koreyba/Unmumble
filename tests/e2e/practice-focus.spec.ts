import { expect, test } from "@playwright/test";

// Keep provider timing and the presence of the full-video shortcut deterministic.
test.beforeEach(async ({ page }) => {
  await page.route("https://youglish.com/public/emb/widget.js", route => route.fulfill({
    contentType: "application/javascript",
    body: `
      window.YG = { Widget: class {
        constructor(id, { events }) { this.events = events; }
        fetch(query) {
          queueMicrotask(() => {
            const video = "example0001";
            this.events.onFetchDone({ totalResult: 1 });
            this.events.onVideoChange({ video, trackNumber: 0 });
            this.events.onPlayerReady();
            this.pause();
            this.events.onCaptionChange({
              id: "c1", video, current_time: 15,
              caption: "Can you [[[ " + query.replaceAll('"', '').trim() + " ]]] today?"
            });
          });
        }
        play() { this.events.onPlayerStateChange({ state: 1 }); }
        pause() { this.events.onPlayerStateChange({ state: 2 }); }
        setSpeed(speed) { this.events.onSpeedChange({ speed }); }
      } };
      window.onYouglishAPIReady();
    `,
  }));
});

for (const view of ["focus", "compact"]) {
  test(`${view} keeps the toolbar above the video and the navigation reachable`, async ({ page, isMobile }) => {
    await page.goto(`/trainer?view=${view}&phrase=tell+me`);
    const button = (name: string) => page.getByRole("button", { name, exact: true });
    const docked = view === "focus" && isMobile;
    await expect(button("Continue in video")).toBeVisible();
    await expect(page.locator("mark")).toHaveText("tell me");
    await expect(button("Full phrase")).toBeHidden();
    if (!docked) await button("Menu").click();
    const nav = page.getByRole("navigation", { name: "Primary navigation" });
    await expect(nav.getByRole("link", { name: "Practice" })).toHaveAttribute("aria-current", "page");
    if (docked) {
      const bounds = await nav.boundingBox();
      expect(bounds!.y + bounds!.height).toBeCloseTo(page.viewportSize()!.height, 0);
    } else await button("Close").click();

    await button("Practice settings").click();
    await expect(page.getByLabel("Accent", { exact: true })).toBeVisible();
    await expect(button("YouGlish")).toHaveAttribute("aria-pressed", "true");
    await button("Close").click();
    await button("Play playback").click();
    await button("Pause playback").click();
    await button("Slow playback").click();
    await expect(button("Slow playback").getByText("0.75×")).toBeVisible();
    await expect(button("Slow playback")).toHaveAttribute("aria-pressed", "true");
    await button("Save current clip").click();
    await expect(button("Remove current clip from saved")).toBeEnabled();
    await button("Continue in video").click();
    await expect(page).toHaveURL(/fullVideo=1/);
    expect(new URL(page.url()).searchParams.get("view")).toBe(view);
    await expect(button("Next video")).toBeHidden();
    await expect(button("Play playback")).toBeVisible();
    await button("Back").click();
    await expect(button("Next video")).toBeVisible();
  });
}

test("a 240-character heading opens in full without displacing playback", async ({ page, isMobile }) => {
  if (isMobile) await page.setViewportSize({ width: 320, height: 568 });
  for (const phrase of ["At the end of the day I would ".repeat(8).trim(), "m".repeat(240)]) {
    await page.goto("/trainer?view=focus&phrase=" + encodeURIComponent(phrase));
    await expect(page.locator("#watchFullVideoBtn")).toBeVisible();
    const title = page.locator("h1");
    const rows = await title.evaluate(node => node.clientHeight / parseFloat(getComputedStyle(node).lineHeight));
    expect(rows).toBeLessThan(2.1);
    const play = page.locator("#playPauseBtn");
    const before = (await play.boundingBox())!;
    const frame = (await page.locator("#widgetFrame").boundingBox())!;
    expect(before.y + before.height).toBeLessThan(frame.y);
    const buttons = await page.locator("#playerControls button:visible").evaluateAll(nodes =>
      nodes.map(node => {
        const { x, y, width, height } = node.getBoundingClientRect();
        return { x, right: x + width, center: y + height / 2, width, height };
      }));
    expect(buttons).toHaveLength(7);
    for (const button of buttons) {
      expect(button.x).toBeGreaterThanOrEqual(0);
      expect(button.right).toBeLessThanOrEqual(page.viewportSize()!.width);
      expect(Math.min(button.width, button.height)).toBeGreaterThanOrEqual(44);
      expect(button.center).toBeCloseTo(before.y + before.height / 2, 0);
    }
    await page.getByRole("button", { name: "Full phrase" }).click();
    const dialog = page.getByRole("dialog", { name: "Full phrase" });
    await expect(dialog).toContainText(phrase);
    expect(await dialog.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
    await dialog.getByRole("button", { name: "Close" }).click();
    expect((await play.boundingBox())!.y).toBeCloseTo(before.y, 0);
  }
});
