import { expect, test } from "@playwright/test";
import { stubCatalog } from "./helpers/catalog";

test("the Beta label fits between the logo and navigation on every screen", async ({ page, isMobile }) => {
  await page.goto("/");
  const badge = page.locator(".site-beta-badge");
  await expect(badge).toBeVisible();
  await expect(badge).toHaveText("Beta");
  for (const width of isMobile ? [320, 390] : [768, 1280]) {
    await page.setViewportSize({ width, height: 800 });
    const logo = (await page.locator(".site-brand-logo").boundingBox())!;
    const label = (await badge.boundingBox())!;
    const next = (await page.locator(isMobile ? ".site-account" : ".site-primary-links").boundingBox())!;
    expect(label.x).toBeGreaterThan(logo.x + logo.width);
    expect(label.x + label.width).toBeLessThan(next.x);
  }
});

test("the new layout is the default across the whole site and opens a phrase in Practice", async ({ page, isMobile }) => {
  await stubCatalog(page);
  await page.route("https://youglish.com/**", route => route.abort());
  await page.goto("/");
  const menu = page.getByRole("navigation", { name: "Primary navigation" });
  const browse = page.locator(".home-actions").getByRole("link", { name: "Browse Library" });
  await expect(browse).toHaveAttribute("href", "/library");
  await expect(browse).toHaveClass(/ui-button--primary/);
  await expect(page.getByRole("link", { name: /start listening/i })).toHaveCount(0);
  const position = await menu.evaluate(nav => nav.getBoundingClientRect().top / window.innerHeight);
  if (isMobile) expect(position).toBeGreaterThan(0.75);
  else expect(position).toBeLessThan(0.2);

  for (const [label, path] of [["Library", "library"], ["Practice", "practice"], ["Videos", "videos"], ["Settings", "settings"], ["AI Chat", "chat"]]) {
    const link = menu.getByRole("link", { name: label });
    await link.click();
    await expect(page).toHaveURL("/" + path);
    await expect(link).toHaveAttribute("aria-current", "page");
    await expect(page.locator(".site-navigation[data-focus]")).toBeVisible();
  }
  await page.getByRole("button", { name: "all of a sudden" }).click();
  await expect(page.getByText(/the lights went out/)).toBeVisible();
  await page.getByRole("link", { name: "Listen in Practice" }).click();
  await expect(page).toHaveURL(/trainer\?phrase=all%20of%20a%20sudden&play=1/);
  await expect(page.locator("html")).toHaveAttribute("data-practice-view", "focus");
  await menu.getByRole("link", { name: "Library" }).click();
  await expect(page).toHaveURL("/library");
  await page.locator(".site-brand").click();
  await expect(page).toHaveURL("/");
  await expect(page.locator(".home-example")).toHaveCount(3);
  await expect(page.locator(".home-story")).toBeVisible();
});

test("Settings and the theme toggle share a preference and can return to system mode", async ({ page }) => {
  await page.emulateMedia({ colorScheme: "light" });
  await page.goto("/settings");
  await page.getByRole("button", { name: "Dark", exact: true }).click();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  await page.reload();
  await expect(page.getByRole("button", { name: "Dark", exact: true })).toHaveAttribute("aria-pressed", "true");
  await page.locator("[data-theme-toggle]").click();
  await expect(page.getByRole("button", { name: "Light", exact: true })).toHaveAttribute("aria-pressed", "true");
  await page.getByRole("button", { name: "System", exact: true }).click();
  await page.emulateMedia({ colorScheme: "dark" });
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  await expect(page.getByRole("button", { name: "System", exact: true })).toHaveAttribute("aria-pressed", "true");
});

test("the feedback form fits on a narrow phone", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 640 });
  await page.goto("/");
  await page.locator(".feedback-trigger").click();
  const dialog = page.locator(".feedback-dialog");
  await expect(dialog).toBeVisible();
  expect(await dialog.evaluate(el => el.scrollWidth <= el.clientWidth && el.getBoundingClientRect().right <= innerWidth)).toBe(true);
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
});

test("focus error and logout pages return to the redesigned site", async ({ page }) => {
  const response = await page.goto("/missing-page");
  expect(response?.status()).toBe(404);
  await page.getByRole("link", { name: "Back to home" }).click();
  await expect(page).toHaveURL("/");
  let failed = true;
  await page.route("**/api/logout", route => route.fulfill({ status: failed ? 500 : 200, json: {} }));
  await page.goto("/logout");
  await expect(page.getByRole("heading", { name: "Could not sign out" })).toBeVisible();
  failed = false;
  await page.getByRole("button", { name: "Retry" }).click();
  await expect(page).toHaveURL("/");
});

test("the public homepage uses the full design with the short opening", async ({ page }) => {
  const opening = page.locator(".home-opening, .home-phrases");
  const story = page.locator(".landing-sound-card, .landing-problem, .landing-method, .landing-focus, .landing-final, footer");
  await page.goto("/?view=classic");
  const original = await story.allTextContents();
  expect(original).toHaveLength(6);
  await page.goto("/?view=focus");
  const short = await opening.allTextContents();
  expect(short).toHaveLength(2);
  await expect(story).toHaveCount(0);

  await page.goto("/");
  await expect(opening).toHaveText(short);
  await expect(story).toHaveText(original);
  await expect(page.getByRole("heading", { level: 1 })).toHaveCount(1);
  await expect(page.locator(".home-phrases + .home-story")).toBeVisible();
  await expect(page.locator(".landing-final a")).toHaveAttribute("href", "/library");
  await expect(page.locator(".landing-text-link")).toHaveAttribute("href", "/library");
  await expect(page.locator(".site-brand")).toHaveAttribute("href", "/");
  await page.setViewportSize({ width: 320, height: 640 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
});

test("only the Settings account panel shows the email and sign-out action", async ({ page, isMobile }) => {
  const email = "learner.with.a.long.address.for.layout.testing@example.com";
  const user = { id: "learner", email, name: "Learner" };
  await page.route("**/api/session", route => route.fulfill({ json: { user } }));
  await page.route("**/api/integrations", route => route.fulfill({ json: { integrations: [] } }));
  await page.route("**/api/settings/native-language", route => route.fulfill({ json: { languages: [] } }));
  await page.route("**/api/phrases*", route => route.fulfill({ json: { user, phrases: [] } }));
  await page.route("https://youglish.com/**", route => route.abort());
  if (isMobile) await page.setViewportSize({ width: 320, height: 640 });
  for (const path of ["/", "/settings", "/trainer?phrase=did+you"]) {
    await page.goto(path);
    if (isMobile && path.startsWith("/trainer")) await page.getByRole("button", { name: "Practice settings" }).click();
    const progress = page.locator(".site-account").getByRole("link", { name: "Progress" });
    await expect(progress).toBeVisible();
    await expect(progress).toHaveAttribute("href", "/progress");
    await expect(page.locator(".site-account")).not.toContainText(email);
    await expect(page.locator(".site-account a[href='/logout']")).toHaveCount(0);
    await expect(page.getByRole("link", { name: "Sign out", exact: true })).toHaveCount(path === "/settings" ? 1 : 0);
    await expect(page.getByText(email, { exact: true })).toHaveCount(path === "/settings" ? 1 : 0);
    if (path === "/settings") {
      await expect(page.getByRole("region", { name: "Account", exact: true })).toContainText(email);
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    }
  }
});

test("the homepage aligns the app links under Library and MCP with or without the extension", async ({ page, isMobile }) => {
  await page.goto("/");
  const actions = page.locator(".home-actions");
  for (const width of [375, 640, 768, 1024, 1440]) {
    await page.setViewportSize({ width, height: 800 });
    await expect(actions.getByText("Connect MCP", { exact: true })).toBeVisible();
    await expect(actions.locator(".home-extension-cta")).toBeVisible({ visible: !isMobile && width > 760 });
    const [library, mcp, extension, android, ios] = await actions.locator(".ui-button, .home-apps > a, .home-apps > button")
      .evaluateAll(elements => elements.map(el => {
        const { x, y, width, height } = el.getBoundingClientRect();
        return { center: x + width / 2, y, width, height };
      }));
    for (const button of [mcp, extension].filter(box => box.width)) {
      expect(button.y).toBe(library.y);
      expect(button.height).toBe(library.height);
      expect(Math.abs(button.width - library.width)).toBeLessThan(1);
    }
    expect(Math.abs(library.center - android.center)).toBeLessThan(1);
    expect(Math.abs(mcp.center - ios.center)).toBeLessThan(1);
  }
});

test("the homepage links to the Android beta without offering web app installation", async ({ page }) => {
  await page.goto("/");
  await expect(page.locator('link[rel="manifest"]')).toHaveAttribute("href", "/manifest.webmanifest");
  await expect(page.locator("[data-install]")).toHaveCount(0);
  const beta = page.locator(".home-actions").getByRole("link", { name: "Android coming soon Join beta" });
  await expect(beta).toBeVisible();
  await expect(beta).toHaveAttribute("href", "/beta");
  await beta.click();
  await expect(page).toHaveURL("/beta");
  await expect(page.getByRole("heading", { name: "Test Unmumble on Android" })).toBeVisible();
});

test("Settings and the trainer keep web app support without inviting users to install it", async ({ page }) => {
  await page.route("https://youglish.com/**", route => route.abort());
  for (const path of ["/settings", "/integrations", "/trainer?phrase=did+you"]) {
    await page.goto(path);
    await expect(page.locator('link[rel="manifest"]')).toHaveAttribute("href", "/manifest.webmanifest");
    await expect(page.locator("[data-install], #install-help")).toHaveCount(0);
    expect(await page.evaluate(() => {
      const event = new Event("beforeinstallprompt", { cancelable: true });
      window.dispatchEvent(event);
      return event.defaultPrevented;
    })).toBe(true);
  }
  const response = await page.request.get("/manifest.webmanifest");
  expect(response.ok()).toBe(true);
  expect((await response.json()).related_applications).toEqual([
    { platform: "webapp", url: "/manifest.webmanifest", id: new URL("/", page.url()).href },
  ]);
});
