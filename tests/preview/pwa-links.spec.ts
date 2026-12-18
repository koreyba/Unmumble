import { chromium, expect, test } from "@playwright/test";

test("external trainer links open in the browser or reuse the installed app", async ({ baseURL }) => {
  // PWA installation needs full Chromium and a fresh, non-incognito profile.
  const context = await chromium.launchPersistentContext("", { channel: "chromium", headless: true });
  const manifestId = new URL("/", baseURL).href;
  const chat = context.pages()[0];
  const cdp = await context.newCDPSession(chat);
  try {
    await context.route("https://youglish.com/**", route => route.abort());
    await chat.route("https://chat.test/", route => route.fulfill({
      contentType: "text/html",
      body: `<a target="_blank" rel="noopener" href="${baseURL}/trainer?phrase=flutter">First</a>
             <a target="_blank" rel="noopener" href="${baseURL}/trainer?phrase=rock+%26+roll%3F">Next</a>`,
    }));
    await chat.goto("https://chat.test/");
    const openFirstLink = async () => {
      const [trainer] = await Promise.all([context.waitForEvent("page"), chat.getByText("First").click()]);
      await expect(trainer.locator("#viewerPhrase")).toHaveText("flutter");
      return trainer;
    };

    const tab = await openFirstLink();
    await expect(tab.locator('link[rel="manifest"]')).toHaveAttribute("href", "/manifest.webmanifest");
    expect(await tab.evaluate(() => matchMedia("(display-mode: standalone)").matches)).toBe(false);
    await tab.close();

    await cdp.send("PWA.install", { manifestId, installUrlOrBundleUrl: manifestId });
    try {
      await cdp.send("PWA.changeAppUserSettings", { manifestId, displayMode: "standalone", linkCapturing: true });
      const app = await openFirstLink();
      expect(await app.evaluate(() => matchMedia("(display-mode: standalone)").matches)).toBe(true);
      await chat.bringToFront();
      await chat.getByText("Next").click();
      await expect(app.locator("#viewerPhrase")).toHaveText("rock & roll?");
      expect(context.pages()).toHaveLength(2);
    } finally {
      await cdp.send("PWA.uninstall", { manifestId });
    }
  } finally {
    await context.close();
  }
});
