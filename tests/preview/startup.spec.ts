import { expect, test } from "@playwright/test";

test("the launch page preloads versioned scripts and still checks the current session on reopen", async ({ context, page }) => {
  const first = await page.goto("/");
  expect(first?.headers()["cache-control"]).toMatch(/no-cache|no-store/);
  await expect(page.locator(".site-brand-logo")).toHaveCSS("background-image", /\/assets\/unmumble-logo-/);
  const scripts = await page.locator("head script[src]").evaluateAll(nodes =>
    nodes.map(node => node.getAttribute("src")),
  );
  const preloads = await page.locator('link[rel="preload"][as="script"]').evaluateAll(nodes =>
    nodes.map(node => node.getAttribute("href")),
  );
  for (const name of ["interface-language", "install", "theme-controller"]) {
    const src = scripts.find(path => path?.startsWith("/assets/" + name + "-"));
    expect(src, name).toBeTruthy();
    expect(preloads).toContain(src);
    const response = await page.request.get(src!);
    expect(response.ok()).toBe(true);
    expect(response.headers()["cache-control"]).toContain("immutable");
  }

  await page.evaluate(async () => { await navigator.serviceWorker.ready; });
  await page.close();
  const reopened = await context.newPage();
  const session = reopened.waitForResponse("**/api/session");
  await reopened.goto("/");
  await expect(reopened.locator("#home-headline")).toBeVisible();
  expect(await reopened.evaluate(() => Boolean(navigator.serviceWorker.controller))).toBe(true);
  expect((await session).headers()["cache-control"]).toContain("no-store");
});

test("Chat and the phrase workspace load their own styles only where needed", async ({ page }) => {
  for (const path of ["/", "/chat", "/practice", "/library"]) {
    await page.goto(path);
    const styles = await page.locator('link[rel="stylesheet"]').evaluateAll(nodes =>
      nodes.map(node => node.getAttribute("href")).join(" "),
    );
    expect(styles.includes("/assets/ai-practice-chat-"), path).toBe(path === "/chat");
    expect(styles.includes("/assets/phrase-workspace-"), path).toBe(path === "/practice" || path === "/library");
  }
});
