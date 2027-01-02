import { expect, test } from "@playwright/test";
import { learner, signedIn } from "./helpers/settings";

test("chat customization persists the toggle, handles a failed save and fits narrow screens", async ({ page, isMobile }) => {
  await signedIn(page);
  if (isMobile) await page.setViewportSize({ width: 320, height: 640 });
  let mixEnglish = true;
  let failed = true;
  await page.route("**/api/settings/chat", route => {
    const request = route.request();
    if (request.method() === "PATCH") {
      expect(request.postDataJSON()).toEqual({ accountId: learner.id, patch: { mixEnglish: !mixEnglish } });
      if (failed) return route.fulfill({ status: 503, json: {} });
      mixEnglish = !mixEnglish;
    }
    return route.fulfill({ json: { accountId: learner.id, settings: { mixEnglish } } });
  });
  await page.goto("/settings");
  await page.getByRole("link", { name: "Customize chat" }).click();
  await expect(page).toHaveURL(/\/settings\?section=chat$/);
  const toggle = page.getByRole("switch", { name: "Mix in English words" });
  await expect(toggle).toBeChecked();
  await toggle.click();
  await expect(page.getByRole("alert")).toContainText("Could not save");
  await expect(toggle).toBeChecked();
  failed = false;
  await toggle.click();
  await expect(toggle).not.toBeChecked();
  await expect(page.getByRole("alert")).toHaveCount(0);
  await page.reload();
  await expect(toggle).not.toBeChecked();
  await toggle.press("Space");
  await expect(page.locator("output.settings-saved")).toBeVisible();
  await expect(toggle).toBeChecked();
  expect(mixEnglish).toBe(true);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.locator("main").getByRole("link", { name: "Settings" }).click();
  await expect(page.getByRole("combobox", { name: "Native Language" })).toHaveValue("Ukrainian");
});

test("wrong account data stays hidden until a successful retry", async ({ page }) => {
  await signedIn(page);
  let accountId = "other";
  await page.route("**/api/settings/chat", route =>
    route.fulfill({ json: { accountId, settings: { mixEnglish: true } } }));
  await page.goto("/settings?section=chat");
  await expect(page.getByRole("alert")).toContainText("Could not load chat settings");
  await expect(page.getByRole("switch")).toHaveCount(0);
  accountId = learner.id;
  await page.getByRole("button", { name: "Retry" }).click();
  await expect(page.getByRole("switch")).toBeChecked();
});

test("guest and demo sessions never load private chat settings", async ({ page }) => {
  await signedIn(page);
  const requests: string[] = [];
  await page.route("**/api/settings/chat", route => {
    requests.push(route.request().method());
    return route.abort();
  });
  for (const user of [null, { ...learner, id: "demo:shared" }]) {
    await page.route("**/api/session", route => route.fulfill({ json: { user } }));
    await page.goto("/settings?section=chat");
    await expect(page.getByRole("combobox", { name: "Interface language" })).toBeVisible();
    await expect(page.getByRole("link", { name: "Customize chat" })).toHaveCount(0);
  }
  expect(requests).toEqual([]);
});
