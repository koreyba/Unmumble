import { expect, test } from "@playwright/test";
import { stubAccount } from "./helpers/account";

test.use({ timezoneId: "Europe/Zagreb" });

test("the trainer and app record a visible visit once per account and local date", async ({ page }) => {
  await stubAccount(page);
  await page.route("https://youglish.com/**", route => route.abort());
  await page.route("**/api/settings/trainer-tour", route => route.fulfill({ json: { status: "skipped" } }));
  await page.clock.setFixedTime(Date.parse("2026-12-29T22:59:00Z"));
  let date = "2026-12-29";
  const visits: string[] = [];
  await page.route("**/api/progress/visit", route => {
    expect(route.request().method()).toBe("POST");
    const body = route.request().postDataJSON();
    expect(body.timeZone).toBe("Europe/Zagreb");
    visits.push(body.accountId);
    return route.fulfill({ json: { date } });
  });
  const recorded = () => page.evaluate(() => localStorage.getItem("unmumble.visit.v1:learner"));
  await page.goto("/trainer?phrase=did+you");
  await expect.poll(recorded).toBe(date);
  await page.goto("/");
  await expect(page.locator(".site-progress")).toBeVisible();
  await page.evaluate(() => {
    Object.defineProperty(document, "visibilityState", { configurable: true, value: "hidden" });
    document.dispatchEvent(new Event("visibilitychange"));
  });
  date = "2026-12-30";
  await page.clock.setFixedTime(Date.parse("2026-12-29T23:01:00Z"));
  await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
  expect(visits).toEqual(["learner"]);
  await page.evaluate(() => {
    Reflect.deleteProperty(document, "visibilityState");
    document.dispatchEvent(new Event("visibilitychange"));
    document.dispatchEvent(new Event("visibilitychange"));
  });
  await expect.poll(recorded).toBe(date);
  expect(visits).toEqual(["learner", "learner"]);

  for (const id of ["demo:play-shared", "second"]) {
    await page.route("**/api/session", route => route.fulfill({ json: { user: { id } } }));
    await page.reload();
    await expect(page.locator(".site-progress")).toBeVisible();
  }
  await expect.poll(() => visits).toEqual(["learner", "learner", "second"]);
});

test("only signed-in users see the Progress shortcut, with room for all header controls", async ({ page, isMobile }) => {
  await page.route("**/api/session", route => route.fulfill({ json: { user: null } }));
  await page.goto("/settings");
  await expect(page.locator("main a[href^='/login']")).toBeVisible();
  await expect(page.locator("a[href='/progress']")).toHaveCount(0);

  await stubAccount(page);
  await page.route("**/api/integrations", route => route.fulfill({ json: { integrations: [] } }));
  await page.route("**/api/settings/native-language", route => route.fulfill({ json: { languages: [] } }));
  await page.route("**/api/progress/visit", route => route.abort());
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
    expect(controls[0].left).toBeGreaterThan(left.x + left.width);
    expect(controls[1].left).toBeGreaterThanOrEqual(controls[0].right);
    expect(controls[1].width).toBeGreaterThanOrEqual(44);
    expect(controls[2].left).toBeGreaterThanOrEqual(controls[1].right);
    expect(controls[2].right).toBeLessThanOrEqual(width);
  }
});
