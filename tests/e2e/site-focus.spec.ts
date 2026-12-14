import { expect, test } from "@playwright/test";

test("the focus preview stays active across the whole site and opens a phrase in Practice", async ({ page, isMobile }) => {
  await page.route("https://youglish.com/**", route => route.abort());
  await page.goto("/?view=focus");
  const menu = page.getByRole("navigation", { name: "Primary navigation" });
  await expect(page.getByRole("link", { name: "Start listening" })).toHaveAttribute("href", /trainer\?view=focus&phrase=you/);
  const position = await menu.evaluate(nav => nav.getBoundingClientRect().top / window.innerHeight);
  if (isMobile) expect(position).toBeGreaterThan(0.75);
  else expect(position).toBeLessThan(0.2);

  for (const [label, path] of [["Library", "library"], ["Practice", "practice"], ["Videos", "videos"], ["Settings", "settings"], ["AI Chat", "chat"]]) {
    const link = menu.getByRole("link", { name: label });
    await link.click();
    await expect(page).toHaveURL("/" + path + "?view=focus");
    await expect(link).toHaveAttribute("aria-current", "page");
    await expect(page.locator(".site-navigation[data-focus]")).toBeVisible();
  }
  await page.getByRole("button", { name: "all of a sudden" }).click();
  await expect(page.getByText(/the lights went out/)).toBeVisible();
  await page.getByRole("link", { name: "Listen in Practice" }).click();
  await expect(page).toHaveURL(/trainer\?view=focus&phrase=all%20of%20a%20sudden&play=1/);
  await expect(page.locator("html")).toHaveAttribute("data-practice-view", "focus");
  await menu.getByRole("link", { name: "Library" }).click();
  await expect(page).toHaveURL("/library?view=focus");
  await page.locator(".site-brand").click();
  await expect(page).toHaveURL("/?view=focus");
  await expect(page.locator(".home-example")).toHaveCount(3);
});

test("Settings and the theme toggle share a preference and can return to system mode", async ({ page }) => {
  await page.emulateMedia({ colorScheme: "light" });
  await page.goto("/settings?view=focus");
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
  await page.goto("/?view=focus");
  await page.locator(".feedback-trigger").click();
  const dialog = page.locator(".feedback-dialog");
  await expect(dialog).toBeVisible();
  expect(await dialog.evaluate(el => el.scrollWidth <= el.clientWidth && el.getBoundingClientRect().right <= innerWidth)).toBe(true);
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
});

test("focus error and logout pages return to the redesigned site", async ({ page }) => {
  const response = await page.goto("/missing-page?view=focus");
  expect(response?.status()).toBe(404);
  await page.getByRole("link", { name: "Back to home" }).click();
  await expect(page).toHaveURL("/?view=focus");
  let failed = true;
  await page.route("**/api/logout", route => route.fulfill({ status: failed ? 500 : 200, json: {} }));
  await page.goto("/logout?view=focus");
  await expect(page.getByRole("heading", { name: "Could not sign out" })).toBeVisible();
  failed = false;
  await page.getByRole("button", { name: "Retry" }).click();
  await expect(page).toHaveURL("/?view=focus");
});

test("the extended preview starts with the short page and keeps the original learning sections", async ({ page }) => {
  const opening = page.locator(".home-opening, .home-phrases");
  const story = page.locator(".landing-sound-card, .landing-problem, .landing-method, .landing-focus, .landing-final, footer");
  await page.goto("/");
  const original = await story.allTextContents();
  expect(original).toHaveLength(6);
  await page.goto("/?view=focus");
  const short = await opening.allTextContents();
  expect(short).toHaveLength(2);
  await expect(story).toHaveCount(0);

  await page.goto("/?view=focus&landing=full");
  await expect(opening).toHaveText(short);
  await expect(story).toHaveText(original);
  await expect(page.getByRole("heading", { level: 1 })).toHaveCount(1);
  await expect(page.locator(".home-phrases + .home-story")).toBeVisible();
  await expect(page.locator(".landing-final a")).toHaveAttribute("href", /trainer\?view=focus&phrase=you.*&play=1/);
  await expect(page.locator(".landing-text-link")).toHaveAttribute("href", "/library?view=focus");
  await expect(page.locator(".site-brand")).toHaveAttribute("href", "/?view=focus&landing=full");
  await page.setViewportSize({ width: 320, height: 640 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
});
