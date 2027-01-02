import { expect, test, type Page } from "@playwright/test";
import { chooseInterfaceLanguage, interfaceLanguagePicker } from "../helpers/language-picker";

const settings = ".site-primary-link[href='/settings'] .site-primary-link-label";

// Record the labels seen before paint, not just the final hydrated DOM.
async function recordLabels(page: Page) {
  await page.addInitScript(selector => {
    const labels = new Set<string>();
    const frame = () => {
      const label = document.querySelector(selector)?.textContent?.trim();
      if (label && !labels.has(label)) {
        labels.add(label);
        document.documentElement.dataset.seenLabels = Array.from(labels).join("|");
      }
      requestAnimationFrame(frame);
    };
    requestAnimationFrame(frame);
  }, settings);
}

async function expectOnly(page: Page, label: string) {
  await expect(page.locator(settings)).toHaveText(label);
  await page.evaluate(() => new Promise<void>(resolve => requestAnimationFrame(() => resolve())));
  await expect(page.locator("html")).toHaveAttribute("data-seen-labels", label);
}

test("the first document uses this request's language and is never shared between visitors", async ({ request }) => {
  for (const [accept, cookie, lang, label] of [
    ["en", "unmumble_ui=ru", "ru", "Настройки"],
    ["ru-RU, en;q=0.5", "unmumble_ui=en", "en", "Settings"],
    ["de;q=0.3, fr-CA;q=0.9", "unmumble_ui=unsupported", "fr", "Réglages"],
    ["pt-PT, en;q=0.2", "", "pt-BR", "Ajustes"],
    ["ru;q=0, ja", "", "en", "Settings"],
  ]) {
    const response = await request.get("/library", { headers: { "Accept-Language": accept, Cookie: cookie } });
    expect(response.status()).toBe(200);
    const html = await response.text();
    expect(html.match(/<html lang="([^"]+)"/)?.[1]).toBe(lang);
    expect(html).toContain('class="site-primary-link-label">' + label + '</span>');
    expect(response.headers()["cache-control"]).toMatch(/private|no-store/);
  }
});

test("Settings to Library renders the selected language on every frame without catalog requests", async ({ page }) => {
  await recordLabels(page);
  await page.goto("/settings");
  await chooseInterfaceLanguage(page, "ru");
  await expect(page.locator(settings)).toHaveText("Настройки");
  await expect(page).toHaveTitle("Настройки | Unmumble");
  await page.route("**/locales/*.json", route => route.abort());
  await page.locator(".site-primary-link[href='/library']").click();
  await expect(page.locator(".library-toolbar")).toBeVisible();
  await expectOnly(page, "Настройки");
  await page.locator(settings).click();
  await expect(interfaceLanguagePicker(page)).toHaveAttribute("value", "ru");
  await expectOnly(page, "Настройки");
  await chooseInterfaceLanguage(page, "auto");
  await page.reload();
  await expect(interfaceLanguagePicker(page)).toHaveAttribute("value", "auto");
  await expectOnly(page, "Settings");
});

for (const entry of ["/settings", "/trainer?phrase=tell+me"]) {
  test(`an existing local preference is migrated once when entering via ${entry}`, async ({ page, context }) => {
    await page.addInitScript(() => localStorage.setItem("unmumble:interface-language", "de"));
    await recordLabels(page);
    await page.route("https://youglish.com/**", route => route.abort());
    await page.route("**/locales/*.json", route => route.abort());
    let documents = 0;
    page.on("request", request => { if (request.isNavigationRequest() && request.frame() === page.mainFrame()) documents++; });
    await page.goto(entry, { waitUntil: "commit" });
    if (entry === "/settings") await expect(interfaceLanguagePicker(page)).toHaveAttribute("value", "de");
    await expectOnly(page, "Einstellungen");
    expect((await context.cookies()).find(c => c.name === "unmumble_ui")?.value).toBe("de");
    const previous = documents;
    expect(previous).toBeLessThanOrEqual(2);
    await page.locator(".site-primary-link[href='/videos']").click();
    await expect(page).toHaveURL("/videos");
    await expectOnly(page, "Einstellungen");
    expect(documents).toBe(previous + 1);
  });
}

test("the trainer never paints English navigation when HTML pauses after the header", async ({ page, context, baseURL }) => {
  await context.addCookies([{ name: "unmumble_ui", value: "de", url: baseURL! }]);
  await recordLabels(page);
  await page.route("https://youglish.com/**", route => route.abort());
  await page.route("**/locales/*.json", route => route.abort());
  await page.route(url => url.pathname === "/trainer", async route => {
    const response = await route.fetch();
    const html = await response.text();
    // Pause parsing before the navigation script, as if the next chunk had not arrived.
    const split = html.indexOf("<script", html.indexOf("</header>"));
    expect(split).toBeGreaterThan(html.indexOf('href="/settings"'));
    const body = html.slice(0, split) + '<script src="/hold-navigation.js"></script>' + html.slice(split);
    await route.fulfill({ response, body });
  });
  const resume = Promise.withResolvers<void>();
  await page.route("**/hold-navigation.js", async route => {
    await resume.promise;
    await route.fulfill({ contentType: "text/javascript", body: "" });
  });
  try {
    await page.goto("/trainer?phrase=tell+me", { waitUntil: "commit" });
    await expect(page.locator('script[src="/hold-navigation.js"]')).toBeAttached();
    await page.evaluate(() => new Promise<void>(resolve => requestAnimationFrame(() => resolve())));
  } finally {
    resume.resolve();
  }
  await expectOnly(page, "Einstellungen");
});

test.describe("automatic language", () => {
  test.use({ locale: "ru-RU" });

  test("the static trainer shows the same localized navigation before playback starts", async ({ page }) => {
    await recordLabels(page);
    await page.route("https://youglish.com/**", route => route.abort());
    await page.route("**/locales/*.json", route => route.abort());
    await page.goto("/trainer?phrase=tell+me");
    await expect(page.locator("#viewerPhrase")).toHaveText("tell me");
    await expectOnly(page, "Настройки");
    await page.locator(settings).click();
    await expect(interfaceLanguagePicker(page)).toHaveAttribute("value", "auto");
    await expectOnly(page, "Настройки");
  });
});
