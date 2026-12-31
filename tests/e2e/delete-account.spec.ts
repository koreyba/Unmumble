import { expect, test } from "@playwright/test";

const user = { id: "demo:play-test", email: "play-demo@unmumble.invalid", name: "Test" };
const personal = "unmumble-trainer-v1:demo%3Aplay-test";

test("guests can find deletion instructions without installing the app or signing in", async ({ page }) => {
  await page.route("**/api/session", route => route.fulfill({ json: { user: null } }));
  await page.addInitScript(() => localStorage.setItem("unmumble:interface-language", "ru"));
  await page.setViewportSize({ width: 320, height: 680 });
  await page.goto("/delete-account");
  const main = page.getByRole("main");
  await expect(main.getByRole("heading", { name: "Удаление аккаунта Unmumble" })).toBeVisible();
  await expect(main.getByRole("link", { name: "Войти через Google" })).toHaveAttribute("href", "/sign-in?returnTo=%2Fdelete-account");
  await expect(main.locator('a[href="/privacy"]')).toBeVisible();
  await expect(main.locator('a[href^="mailto:"]')).toBeVisible();
  await expect(main.getByRole("button")).toHaveCount(0);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});

test("requires explicit confirmation and clears local data only on success", async ({ page }) => {
  await page.addInitScript(key => {
    localStorage.setItem(key, "private");
    localStorage.setItem("unmumble-trainer-v1:anonymous", "guest");
    Object.assign(window, { Capacitor: { isNativePlatform: () => true } });
  }, personal);
  await page.route("**/api/session", route => route.fulfill({ json: { user } }));
  let attempts = 0;
  let logouts = 0;
  await page.route("**/api/delete-account", route => {
    expect(route.request().method()).toBe("POST");
    expect(route.request().postDataJSON()).toEqual({ accountId: user.id, confirmation: "DELETE" });
    attempts += 1;
    return route.fulfill({ status: attempts === 1 ? 409 : 200, json: { deleted: attempts > 1 } });
  });
  await page.route("**/api/logout", route => {
    expect(route.request().method()).toBe("POST");
    logouts += 1;
    return route.fulfill({ json: { signedOut: true } });
  });
  await page.goto("/delete-account");
  const main = page.getByRole("main");
  await expect(main.getByText(user.email)).toBeVisible();
  await expect(main.getByText(/This account is shared/)).toBeVisible();
  const start = main.getByRole("button", { name: "Delete my account" });
  const confirmation = main.getByRole("textbox");
  const submit = main.getByRole("button", { name: "Permanently delete account" });
  await start.click();
  await confirmation.fill("delete");
  await expect(submit).toBeDisabled();
  await confirmation.fill("DELETE");
  await expect(submit).toBeEnabled();
  await main.getByRole("button", { name: "Cancel" }).click();
  expect(attempts).toBe(0);
  await start.click();
  await expect(confirmation).toHaveValue("");
  await confirmation.fill("DELETE");
  await submit.click();
  await expect(main.getByRole("alert")).toBeVisible();
  expect(await page.evaluate(key => localStorage.getItem(key), personal)).toBe("private");
  expect(logouts).toBe(0);
  await main.getByRole("button", { name: "Check again" }).click();
  await start.click();
  await expect(confirmation).toHaveValue("");
  await confirmation.fill("DELETE");
  await submit.click();
  await expect(main.getByRole("heading", { name: "Account deleted" })).toBeVisible();
  expect(attempts).toBe(2);
  expect(logouts).toBe(1);
  expect(await page.evaluate(key => localStorage.getItem(key), personal)).toBeNull();
  expect(await page.evaluate(() => localStorage.getItem("unmumble-trainer-v1:anonymous"))).toBe("guest");
});
