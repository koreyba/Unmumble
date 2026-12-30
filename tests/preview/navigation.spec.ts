import { expect, test } from "@playwright/test";

// Exercise the page boundary independently of service worker recovery.
test.use({ serviceWorkers: "block" });

test("guests get the Unmumble extension privacy policy without a redirect", async ({ request }) => {
  const response = await request.get("/privacy", { maxRedirects: 0 });
  expect(response.status()).toBe(200);
  expect(response.headers()["content-type"]).toContain("text/html");
  const html = await response.text();
  expect(html).toContain("Privacy Policy for Unmumble — Translate Subtitles as You Watch");
  expect(html).toContain('href="mailto:koreybadenis@gmail.com"');
});

test.describe("extension privacy disclosure", () => {
  test.use({ javaScriptEnabled: false });

  test("guests can reach the Limited Use statement in one click from home", async ({ page }) => {
    await page.goto("/");
    await page.getByRole("link", { name: "Privacy policy", exact: true }).click();
    await expect(page).toHaveURL("/privacy");
    await expect(page.getByRole("heading", { name: "Limited Use", exact: true })).toBeVisible();
    await expect(page.getByText(/complies with the Chrome Web Store User Data Policy/)).toBeVisible();
    await expect(page.getByRole("link", { name: "Limited Use requirements" })).toHaveAttribute(
      "href", "https://developer.chrome.com/docs/webstore/program-policies/limited-use",
    );
  });
});

test("navigation always checks for the current HTML build", async ({ request }) => {
  for (const path of ["/", "/beta", "/settings", "/library", "/chat", "/practice", "/videos", "/privacy", "/terms", "/delete-account"]) {
    const response = await request.get(path);
    expect(response.status(), path).toBe(200);
    const policy = response.headers()["cache-control"];
    expect(policy, path).toMatch(/no-store|no-cache|max-age=0, must-revalidate/);
    expect(policy, path).not.toContain("stale-while-revalidate");
  }
});

test("one click from Settings recovers when the navigation module is temporarily missing", async ({ page }) => {
  await page.goto("/settings");
  await page.reload();
  let requests = 0;
  await page.route("**/assets/site-navigation-*.js", route => {
    requests++;
    return requests === 1 ? route.fulfill({ status: 404 }) : route.continue();
  });
  await page.locator(".site-brand").click();
  await expect.poll(() => requests).toBe(2);
  await expect(page.locator("#home-headline")).toBeVisible();
  await page.getByRole("link", { name: "Library", exact: true }).click();
  await expect(page.locator(".library-toolbar")).toBeVisible();
});

test("a persistent module failure leaves a working retry and preserves the URL", async ({ page }) => {
  let requests = 0;
  await page.route("**/assets/ai-practice-chat-*.js", route => {
    requests++;
    return route.fulfill({ status: 404 });
  });
  const url = "/chat?chat=existing#last";
  await page.goto(url);
  await expect.poll(() => requests).toBe(2);
  const retry = page.getByRole("button", { name: "Retry" });
  await expect(retry).toBeVisible();
  await expect(page).toHaveURL(url);
  await page.unroute("**/assets/ai-practice-chat-*.js");
  await retry.click();
  await expect(page.locator(".site-navigation")).toBeVisible();
  await expect(page).toHaveURL(url);
  expect(requests).toBe(2);
});

test("a render error shows a fallback without automatically retrying the page", async ({ page }) => {
  let loads = 0;
  await page.route("**/assets/site-navigation-*.js", route => {
    loads++;
    return route.fulfill({ contentType: "text/javascript", body: 'throw new Error("test initialization failure")' });
  });
  await page.goto("/");
  await expect(page.getByRole("button", { name: "Retry" })).toBeVisible();
  await expect(page.getByRole("alert")).not.toContainText("test initialization failure");
  expect(loads).toBe(1);
  await page.unroute("**/assets/site-navigation-*.js");
  await page.getByRole("link", { name: "Return to Library" }).click();
  await expect(page.locator(".library-toolbar")).toBeVisible();
});

for (const scenario of [
  { title: "AI service error", status: 503, json: { error: { code: "provider_failed" } }, message: "The model could not answer." },
  { title: "malformed chat list", status: 200, json: { chats: null }, message: "Could not load practice chats." },
  { title: "invalid conversation", status: 200, json: { chats: [{ id: "c1", title: "Practice" }], generationConfigured: true }, message: "Could not open this chat." },
]) {
  test(`${scenario.title} stays in Chat and leaves navigation usable`, async ({ page }) => {
    await page.route("**/api/session", route => route.fulfill({ json: {
      user: { id: "demo", email: "demo@example.com", name: "Demo" },
    } }));
    await page.route("**/api/ai/chats", route => route.fulfill({ status: scenario.status, json: scenario.json }));
    await page.route("**/api/ai/chats/c1", route => route.fulfill({ json: { chat: { id: "c1", title: "Practice", messages: null, targets: [] } } }));
    await page.goto("/chat");
    await expect(page.locator(".ai-chat-workspace-error")).toContainText(scenario.message);
    await page.getByRole("link", { name: "Settings" }).click();
    await expect(page.locator("#appearance-heading")).toBeVisible();
  });
}
