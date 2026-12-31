import { expect, test } from "@playwright/test";
import { stubAccount } from "./helpers/account";

test("settings show usage, renewal status and plan capabilities without a live checkout", async ({ page }) => {
  await stubAccount(page);
  await page.route("**/api/session", route => route.fulfill({ json: {
    user: { id: "owner", email: "owner@example.org", subscriptionsVisible: true },
  } }));
  const resetAt = Date.now() + 86400000;
  const quota = { used: 2, limit: 30, resetAt, override: null };
  await page.route("**/api/subscription", route => route.fulfill({ json: {
    plan: "core", mode: "enforce", mock: false, owner: true, gift: null,
    paid: [{ sourceKey: 1, provider: "vendor", plan: "core", status: "canceling", until: resetAt, active: true }],
    usage: { youglish: quota, characters: { ...quota, limit: 50000 }, turns: { ...quota, used: 0, limit: 0 } },
  } }));
  await page.route("**/api/integrations", route => route.fulfill({ json: { integrations: [] } }));
  await page.route("**/api/settings/native-language", route => route.fulfill({ json: { languages: [] } }));
  // A slow name request must not move this deep link out of view when it fails.
  const delayedName = Promise.withResolvers<void>();
  await page.route("**/api/settings/name", async route => {
    await delayedName.promise;
    await route.fulfill({ status: 503, json: {} });
  });
  await page.goto("/settings#subscription");
  const section = page.locator("#subscription");
  await expect(section).toContainText("Core", { timeout: 5000 });
  await expect(section.getByRole("heading")).toBeInViewport({ ratio: 1 });
  delayedName.resolve();
  await expect(page.getByText("Could not load your name.")).toBeVisible();
  await expect(section.getByRole("heading")).toBeInViewport({ ratio: 1 });
  await expect(section).toContainText("2 / 30");
  await expect(section).toContainText("Ends");
  await expect(section).not.toContainText("Simulate");
  await expect(page.locator(".member-spending, .member-cost")).toHaveCount(0);
  await expect(section.locator('a[href="/plans"]')).toBeVisible();
  await expect(page.locator('a[href="/admin"], a[href*="export=words"]')).toHaveCount(0);
  await expect(section.getByText("refund")).toHaveCount(0);
});

test("settings show included Pro without an expired subscription warning or renewal", async ({ page }) => {
  await stubAccount(page);
  await page.route("**/api/session", route => route.fulfill({ json: {
    user: { id: "reader", email: "reader@example.org", subscriptionsVisible: true },
  } }));
  const quota = { used: 0, limit: 100, resetAt: Date.now() + 86400000, override: null };
  await page.route("**/api/subscription", route => route.fulfill({ json: {
    plan: "pro", defaultPlan: "pro", mode: "off", mock: false, gift: null,
    paid: [{ sourceKey: 1, provider: "vendor", plan: "pro", status: "revoked", active: false }],
    usage: { youglish: quota, characters: { ...quota, limit: 100000 }, turns: { ...quota, limit: 300 } },
  } }));
  await page.route("**/api/integrations", route => route.fulfill({ json: { integrations: [] } }));
  await page.route("**/api/settings/native-language", route => route.fulfill({ json: { languages: [] } }));
  await page.goto("/settings");
  const section = page.locator("#subscription");
  await expect(section).toContainText("Pro · Included for everyone");
  await expect(section).not.toContainText("Access ended");
  await expect(section).not.toContainText("Renewal on");
  await expect(section.locator('a[href="/plans"]')).toBeVisible();
});

test("settings do not request subscriptions when the customer flag is absent", async ({ page }) => {
  await stubAccount(page);
  let queries = 0;
  await page.route("**/api/subscription", route => {
    queries++;
    return route.fulfill({ status: 404 });
  });
  await page.route("**/api/integrations", route => route.fulfill({ json: { integrations: [] } }));
  await page.route("**/api/settings/native-language", route => route.fulfill({ json: { languages: [] } }));
  await page.goto("/settings");
  await expect(page.locator(".settings-email").first()).toBeVisible();
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await expect(page.locator('#subscription, a[href="/admin"], a[href*="export=words"]')).toHaveCount(0);
  expect(queries).toBe(0);
});

test("the chat explains that new messages require Pro", async ({ page }) => {
  await page.route("**/api/session", route => route.fulfill({ json: {
    user: { id: "student", email: "student@example.org", name: "Test", subscriptionsVisible: true, chatLocked: true },
  } }));
  await page.route("**/api/ai/chats", route => route.fulfill({ json: { chats: [], generationConfigured: true } }));
  await page.goto("/chat");
  await expect(page.locator('.ai-chat-main a[href="/settings#subscription"]')).toContainText("Pro");
});

test("the videos page explains access after a downgrade and keeps history visible", async ({ page }) => {
  await page.route("**/api/session", route => route.fulfill({ json: {
    user: { id: "student", email: "student@example.org", name: "Test", subscriptionsVisible: true, videosLocked: true },
  } }));
  await page.route("**/api/videos", route => route.fulfill({ json: { videos: [{
    videoId: "abcdefghijk", id: "saved", originQuery: "saved example", restoreQuery: "saved example",
    restoreAnchorTime: 3, updatedAt: new Date().toISOString(),
  }] } }));
  await page.route("https://i.ytimg.com/**", route => route.abort());
  await page.goto("/videos");
  await expect(page.locator('a[href="/settings#subscription"]')).toContainText("Core");
  await expect(page.getByText("saved example").first()).toBeVisible();
  await expect(page.locator("button.watch-item")).toBeDisabled();
});
