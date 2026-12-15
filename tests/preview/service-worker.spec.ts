import { expect, test } from "@playwright/test";

test("a missing script and stylesheet recover before the page needs to reload", async ({ context, page }) => {
  await page.goto("/settings");
  await page.evaluate(async () => { await navigator.serviceWorker.ready; });
  await page.reload();
  await expect(page.locator(".site-brand")).toBeVisible();
  expect(await page.evaluate(() => Boolean(navigator.serviceWorker.controller))).toBe(true);

  let navigations = 0;
  page.on("request", request => {
    if (request.isNavigationRequest()) navigations++;
  });
  const errors: string[] = [];
  page.on("pageerror", error => errors.push(error.message));
  const attempts = { script: 0, style: 0 };
  await context.route("**/assets/*", route => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    const type = path.endsWith(".css") ? "style" : "script";
    if (request.serviceWorker() && (type === "style" || path.includes("/site-navigation-"))) {
      attempts[type]++;
      if (attempts[type] === 1) return route.fulfill({ status: 404 });
    }
    return route.continue();
  });
  await page.locator(".site-brand").click();
  await expect(page.locator("#home-headline")).toBeVisible();
  await expect.poll(() => attempts).toEqual({ script: 2, style: 2 });
  await expect(page.locator(".site-primary-link[href='/library']")).toBeVisible();
  expect(errors).toEqual([]);
  expect(navigations).toBe(1);
});
