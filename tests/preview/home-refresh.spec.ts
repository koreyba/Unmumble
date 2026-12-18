import { expect, test } from "@playwright/test";

const home = "/?view=focus#home-headline";

test.beforeEach(async ({ page }) => {
  await page.goto(home);
  await page.evaluate(async () => { await navigator.serviceWorker.ready; });
  await page.reload();
  await expect(page.locator(".feedback-trigger")).toBeVisible();
  expect(await page.evaluate(() => Boolean(navigator.serviceWorker.controller))).toBe(true);
});

for (const fault of ["truncated", "empty"]) {
  test(`home refresh recovers once from a response that is ${fault}`, async ({ page, context }) => {
    let attempts = 0;
    await context.route(url => url.pathname === "/", async route => {
      if (!route.request().serviceWorker() || ++attempts > 1) return route.continue();
      const response = await route.fetch();
      const html = await response.text();
      // The visible page has arrived, but React still needs the remaining chunks.
      const first = html.indexOf("<script>self.__VINEXT_RSC_CHUNKS__");
      expect(first).toBeGreaterThan(html.indexOf('id="home-headline"'));
      const end = html.indexOf("</script>", first) + "</script>".length;
      return route.fulfill({ response, body: fault === "empty" ? "" : html.slice(0, end) });
    });

    const [session] = await Promise.all([
      page.waitForResponse("**/api/session", { timeout: 8000 }),
      page.reload({ waitUntil: "commit" }),
    ]);
    expect(session.ok()).toBe(true);
    await expect(page.locator("#home-headline")).toBeVisible();
    await expect(page.locator(".feedback-trigger")).toBeVisible();
    await expect(page).toHaveURL(home);
    expect(attempts).toBe(2);
  });
}

test("an empty response twice leaves a working manual retry", async ({ page, context }) => {
  let attempts = 0;
  await context.route(url => url.pathname === "/", route => {
    if (!route.request().serviceWorker() || ++attempts > 2) return route.continue();
    return route.fulfill({ contentType: "text/html", body: "" });
  });
  await page.reload();
  await expect(page.getByText("Could not load this page.")).toBeVisible();
  expect(attempts).toBe(2);
  await page.getByRole("button", { name: "Try again" }).click();
  await expect(page.locator("#home-headline")).toBeVisible();
  await expect(page.locator(".feedback-trigger")).toBeVisible();
  await expect(page).toHaveURL(home);
});

test("a cached entry waits for delayed page data without a second navigation", async ({ context, page }) => {
  let documents = 0;
  const extraRequests: string[] = [];
  page.on("request", request => {
    if (new URL(request.url()).pathname === "/.rsc") extraRequests.push(request.url());
  });
  await context.route(url => url.pathname === "/", async route => {
    if (!route.request().serviceWorker() || ++documents > 1) return route.continue();
    const response = await route.fetch();
    const html = await response.text();
    const first = html.indexOf("<script>self.__VINEXT_RSC_CHUNKS__");
    expect(first).toBeGreaterThan(html.indexOf('id="_R_"'));
    // Pause parsing between starting the entry module and the first inline chunk.
    const body = html.slice(0, first) + '<script src="/hold-stream.js"></script>' + html.slice(first);
    return route.fulfill({ response, body });
  });
  await context.route("**/hold-stream.js", async route => {
    await page.waitForFunction(() => "__VINEXT_HYDRATED_AT" in window, undefined, { timeout: 4000 });
    await route.fulfill({ contentType: "text/javascript", body: "" });
  });
  await page.reload();
  await expect(page.locator(".feedback-trigger")).toBeVisible();
  expect(extraRequests).toEqual([]);
  expect(documents).toBe(1);
});

test("the language provider can fail once without losing the selected language", async ({ context, page }) => {
  await page.evaluate(() => window.unmumbleLanguage!.choose("ru"));
  const provider = await page.locator('link[rel="modulepreload"][href*="/interface-language-"]').getAttribute("href");
  expect(provider).toBeTruthy();
  let loads = 0;
  await context.route(provider!, route => {
    if (!route.request().serviceWorker() || ++loads > 1) return route.continue();
    return route.fulfill({ status: 503 });
  });
  await page.reload({ waitUntil: "commit" });
  await expect.poll(() => loads).toBe(2);
  await expect(page.locator(".feedback-trigger")).toBeVisible();
  await expect(page.locator("html")).toHaveAttribute("lang", "ru");
  await expect(page.locator("#home-headline")).toBeVisible();
  await expect(page).toHaveURL(home);
});

test("failure above the page boundary leaves a manual retry after one reload", async ({ context, page }) => {
  let loads = 0;
  const layoutModule = "**/assets/layout-segment-context-*.js";
  await context.route(layoutModule, route => {
    if (!route.request().serviceWorker()) return route.continue();
    loads++;
    return route.fulfill({ contentType: "text/javascript", body: 'throw new Error("layout unavailable")' });
  });
  await page.reload({ waitUntil: "commit" });
  await expect.poll(() => loads).toBe(2);
  const retry = page.getByRole("button", { name: "Retry" });
  await expect(retry).toBeVisible();
  await expect(page).toHaveURL(home);
  await context.unroute(layoutModule);
  await retry.click();
  await expect(page.locator("#home-headline")).toBeVisible();
  await expect(page.locator(".feedback-trigger")).toBeVisible();
  await expect(page).toHaveURL(home);
  expect(await page.evaluate(() => history.state?.unmumbleRetried)).toBeFalsy();
});
