import { expect, test } from "@playwright/test";
import { GERMAN_HOME_SAMPLES } from "../../lib/catalog/german";

test("the homepage renders the selected samples before session discovery and opens the German trainer", async ({ page }) => {
  const session = Promise.withResolvers<void>();
  let lookups = 0;
  await page.addInitScript(() => {
    // A previous English device default must not override this tab.
    localStorage.setItem("unmumble.study", "en");
    sessionStorage.setItem("unmumble.study", "de");
  });
  await page.route("**/api/session", async route => {
    lookups++;
    await session.promise;
    await route.fulfill({ json: { user: { id: "learner" } } });
  });
  await page.route("https://youglish.com/**", route => route.abort());
  await page.goto("/");
  const samples = page.locator(".home-example");
  try {
    await expect(samples.locator('strong[lang="de"]').first()).toBeVisible();
    await expect(page.locator(".course-switch [role=combobox]")).toHaveAttribute("value", "de");
    await expect.poll(() => lookups).toBe(1);
  } finally {
    session.resolve();
  }
  await expect(samples.first()).toBeVisible();
  expect(lookups).toBe(1);
  await expect(samples.locator('strong[lang="de"]')).toHaveText(GERMAN_HOME_SAMPLES.map(item => item.phrase));
  await expect(samples.locator("small")).toHaveText(["Good morning", "Thank you very much", "I don’t know"]);
  await expect(page.locator("main")).not.toContainText("English");
  await expect(page.locator(".home-actions a[href='/library']")).toBeVisible();
  for (const [index, { phrase }] of GERMAN_HOME_SAMPLES.entries()) {
    await expect(samples.nth(index)).toHaveAttribute("href", "/trainer?phrase=" + encodeURIComponent(phrase) + "&play=1&study=de");
  }
  await samples.last().click();
  await expect(page).toHaveURL(/\/trainer\?.*study=de/);
  await expect(page.locator("#viewerPhrase")).toHaveText("Ich weiß nicht");
  expect(await page.evaluate(() => localStorage.getItem("unmumble.study"))).toBe("en");
});

test("a German interface starts with English samples on a fresh browser", async ({ page, context, baseURL }) => {
  await context.addCookies([{ name: "unmumble_ui", value: "de", url: baseURL! }]);
  await page.route("**/api/session", route => route.fulfill({ json: { user: null } }));
  await page.goto("/", { waitUntil: "commit" });
  await expect(page.locator("html")).toHaveAttribute("lang", "de");
  await expect(page.locator(".home-example").first()).toBeVisible();
  await expect(page.locator('.home-example strong[lang="en"]')).toHaveText(["did you", "tell him", "I was gonna say"]);
  await expect(page.locator('.home-example[href$="study=en"]')).toHaveCount(3);
});

test("an unavailable session only loads the public catalog for the chosen course", async ({ page }) => {
  await page.addInitScript(() => sessionStorage.setItem("unmumble.study", "de"));
  await page.route("**/api/session", route => route.fulfill({ status: 503 }));
  await page.route("**/api/catalog?study=de", route => route.fulfill({ json: { cards: [] } }));
  const requests: string[] = [];
  page.on("request", req => {
    const { pathname, search } = new URL(req.url());
    if (/^\/api\/(catalog|phrases|practice-memory)\b/.test(pathname)) requests.push(pathname + search);
  });
  await page.goto("/library");
  await expect(page.locator(".library-toolbar")).toBeVisible();
  await expect.poll(() => requests).toEqual(["/api/catalog?study=de"]);
  await expect(page.locator(".phrase-row")).toHaveCount(0);
});

test("the guest picker leaves room for a long translated sign-in label", async ({ page, context, baseURL }) => {
  await context.addCookies([{ name: "unmumble_ui", value: "fr", url: baseURL! }]);
  await page.route("**/api/session", route => route.fulfill({ json: { user: null } }));
  await page.goto("/");
  await page.locator(".course-switch [role=combobox]").click();
  await expect(page.getByRole("listbox")).toBeVisible();
  await page.evaluate(() => document.fonts.ready);
  for (const width of [320, 390, 768, 1024]) {
    await page.setViewportSize({ width, height: 720 });
    const [brand, nav, account, menu] = await Promise.all(
      [".site-brand-context", ".site-primary-links", ".site-account", ".course-switch .language-options"]
        .map(selector => page.locator(selector).evaluate(el => el.getBoundingClientRect())),
    );
    expect(brand.right).toBeLessThan(width < 761 ? account.left : nav.left);
    if (width >= 761) expect(nav.right).toBeLessThan(account.left);
    expect(menu.left).toBeGreaterThanOrEqual(0);
    expect(account.right).toBeLessThanOrEqual(width);
  }
});

for (const path of ["/library", "/settings", "/settings?section=chat"]) {
  test("the open header picker keeps focus when the session arrives on " + path, async ({ page }) => {
    const session = Promise.withResolvers<void>();
    const user = { id: "learner", name: "Learner", email: "learner@example.com" };
    await page.route("**/api/**", async route => {
      const url = new URL(route.request().url());
      if (url.pathname === "/api/session") await session.promise;
      return route.fulfill({ json: {
        user, phrases: [], integrations: [], languages: [], accountId: user.id,
        settings: { mixEnglish: true, englishLevel: null },
      } });
    });
    await page.goto(path, { waitUntil: "domcontentloaded" });
    const picker = page.locator(".course-switch [role=combobox]");
    try {
      await picker.focus();
      await picker.press("ArrowDown");
      await expect(picker).toHaveAttribute("aria-expanded", "true");
    } finally {
      session.resolve();
    }
    await expect(page.locator(".site-account a[href='/progress']")).toBeVisible();
    await expect(picker).toBeFocused();
    await expect(page.getByRole("option", { name: "Deutsch DE" })).toBeVisible();
  });
}
