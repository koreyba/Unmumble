import { chromium, expect, test } from "@playwright/test";

test("the built site serves Android App Links as public JSON without redirects", async ({ request }) => {
  const response = await request.get("/.well-known/assetlinks.json", { maxRedirects: 0 });
  expect(response.status()).toBe(200);
  expect(response.headers()["content-type"]).toMatch(/^application\/json\b/);
  expect(await response.json()).toEqual([{
    relation: ["delegate_permission/common.handle_all_urls"],
    target: {
      namespace: "android_app", package_name: "online.unmumble.app",
      sha256_cert_fingerprints: [
        "DE:6E:06:99:D6:21:83:B4:92:B2:51:88:30:D8:53:1E:5E:1E:73:DA:EB:F8:2E:3A:AB:34:46:B6:2A:97:37:20",
        "F0:87:3A:CE:F9:E4:80:13:DA:E2:85:AD:9B:9B:4E:19:9D:97:0B:9C:31:EF:D1:FB:E7:54:7C:95:96:3D:A5:C2",
      ],
    },
  }]);
});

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
