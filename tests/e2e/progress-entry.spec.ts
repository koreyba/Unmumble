import { expect, test } from "@playwright/test";
import { stubAccount } from "./helpers/account";

test("the trainer and home page link to Progress for signed-in learners", async ({ page, isMobile }) => {
  await stubAccount(page);
  await page.route("https://youglish.com/**", route => route.abort());
  await page.route("**/api/settings/trainer-tour", route => route.fulfill({ json: { status: "skipped" } }));
  await page.goto("/trainer?phrase=did+you");
  if (isMobile) await page.getByRole("button", { name: "Practice settings" }).click();
  await expect(page.locator("#trainerProgress")).toBeVisible();
  await expect(page.locator("#trainerProgress")).toHaveAttribute("href", "/progress");
  await page.goto("/");
  await expect(page.locator(".site-progress")).toBeVisible();
});

test("only signed-in users see the Progress shortcut, with room for all header controls", async ({ page, isMobile }) => {
  await page.route("**/api/session", route => route.fulfill({ json: { user: null } }));
  await page.goto("/settings");
  await expect(page.locator("main a[href^='/sign-in']")).toBeVisible();
  await expect(page.locator("a[href='/progress']")).toHaveCount(0);

  await stubAccount(page);
  await page.route("**/api/integrations", route => route.fulfill({ json: { integrations: [] } }));
  await page.route("**/api/settings/native-language", route => route.fulfill({ json: { languages: [] } }));
  await page.reload();
  const shortcut = page.locator(".site-account").getByRole("link", { name: "Progress" });
  await expect(shortcut).toHaveAttribute("href", "/progress");
  await expect(page.getByRole("main").getByRole("link", { name: "Progress" })).toHaveAttribute("href", "/progress");
  for (const width of isMobile ? [320, 390] : [768, 1141, 1280]) {
    await page.setViewportSize({ width, height: 740 });
    await expect(shortcut).toBeInViewport({ ratio: 1 });
    const controls = await page.locator(".site-account > *").evaluateAll(items =>
      items.map(item => item.getBoundingClientRect()));
    const left = (await page.locator(isMobile ? ".site-beta-badge" : ".site-primary-links").boundingBox())!;
    expect(controls).toHaveLength(3);
    expect(controls[0].left).toBeGreaterThan(left.x + left.width);
    expect(controls[1].left).toBeGreaterThanOrEqual(controls[0].right);
    expect(controls[1].width).toBeGreaterThanOrEqual(44);
    expect(controls[2].left).toBeGreaterThanOrEqual(controls[1].right);
    expect(controls[2].width).toBeGreaterThanOrEqual(44);
    expect(controls[2].right).toBeLessThanOrEqual(width);
  }
});
