import { readFile, readdir } from "node:fs/promises";
import { expect, test } from "@playwright/test";
import { chooseInterfaceLanguage, interfaceLanguageOptions, interfaceLanguagePicker } from "../helpers/language-picker";
import { stubCatalog } from "./helpers/catalog";

test.use({ locale: "es-MX" });

test("guests can override browser language and return to automatic across pages", async ({ page }) => {
  await page.route("https://youglish.com/**", route => route.abort());
  // Model an empty catalog and a partially translated one, regardless of shipped translations.
  await page.route("**/locales/es.json", route => route.fulfill({ json: {} }));
  await page.route("**/locales/de.json", route => route.fulfill({ json: {
    "nav.settings": "[settings]", "nav.library": "[library]",
    "feedback.open": "[feedback]", "did you": "[never translate a phrase]",
  } }));
  await page.goto("/settings");
  const picker = interfaceLanguagePicker(page);
  await expect(page.locator("h1")).toHaveText("Ajustes");
  // Initial SSR uses the shipped catalog. Only a live switch needs the mock.
  await chooseInterfaceLanguage(page, "en");
  await chooseInterfaceLanguage(page, "auto");
  await expect(picker).toHaveAttribute("value", "auto");
  await expect(picker).toContainText("Español");
  await expect(page.locator("html")).toHaveAttribute("lang", "en");
  await expect(page.getByText(/English is shown/)).toBeVisible();
  await chooseInterfaceLanguage(page, "de");
  await expect(page.locator("h1")).toHaveText("[settings]");
  await expect(page.locator(".site-primary-link[href='/library']")).toHaveText("[library]");
  await expect(page.locator("html")).toHaveAttribute("lang", "de");
  await expect(page.getByRole("button", { name: "[feedback]" })).toBeVisible();
  await page.reload();
  await expect(picker).toHaveAttribute("value", "de");
  await page.goto("/");
  await expect(page.locator("#home-try")).toHaveText("Probier einen Ausdruck aus");
  await expect(page.locator(".home-example strong").first()).toHaveText("did you");
  await page.locator(".home-example").first().click();
  await expect(page.locator("#backBtn")).toHaveAccessibleName("Zurück");
  await expect(page.locator("#viewerPhrase")).toHaveText("did you");
  await expect(page.locator("#practiceSettingsButton")).toHaveAccessibleName("Trainingseinstellungen");
  await expect(page.locator("#playPauseBtn")).toHaveAccessibleName(/Abspielen|Wiedergabe pausieren/);
  await expect(page.locator(".site-primary-link[href='/library']")).toHaveText("Bibliothek");
  await page.goto("/settings");
  await chooseInterfaceLanguage(page, "auto");
  await page.reload();
  await expect(picker).toHaveAttribute("value", "auto");
  await expect(picker).toContainText("Español");
  await expect(page.locator("h1")).toHaveText("Ajustes");
  await expect(page.locator("html")).toHaveAttribute("lang", "es");
});

test("signed-in interface language never writes the native translation target", async ({ page }) => {
  let writes = 0;
  await page.route("**/api/session", route => route.fulfill({ json: {
    user: { id: "learner", email: "learner@example.com", name: "Learner" },
  } }));
  await page.route("**/api/integrations", route => route.fulfill({ json: { integrations: [] } }));
  await page.route("**/api/settings/native-language", route => {
    if (route.request().method() !== "GET") writes++;
    return route.fulfill({ json: { nativeLanguage: "uk", languages: [{ code: "uk", name: "Ukrainian" }] } });
  });
  await page.goto("/settings");
  const picker = interfaceLanguagePicker(page);
  await expect(page.locator("html")).toHaveAttribute("lang", "es");
  await chooseInterfaceLanguage(page, "en");
  await page.reload();
  await expect(picker).toHaveAttribute("value", "en");
  await expect(page.getByRole("combobox", { name: "Native Language" })).toHaveValue("Ukrainian");
  expect(writes).toBe(0);
});

test("a partial live catalog supplies UI messages on each main screen, with English per-key fallback", async ({ page }) => {
  await stubCatalog(page);
  await page.route("**/locales/es.json", route => route.fulfill({ json: {
    "home.browse": "[browse]", "home.why": "[why]", "filters.placeholder": "[search]",
    "practice.toLearn": "[later]", "videos.continueWatching": "[watch]", "chat.examples": "[examples]",
    "settings.appearance": "[appearance]", "settings.guestAccount": "[guest]", "by the way": "[never translate an exercise]",
  } }));
  async function visit(path: string) {
    await page.goto(path);
    await page.evaluate(() => window.dispatchEvent(new Event("languagechange")));
  }
  await visit("/");
  await expect(page.locator(".home-actions a[href='/library']")).toHaveText("[browse]");
  await expect(page.locator(".landing-problem .landing-section-label")).toContainText("[why]");
  await visit("/library");
  await expect(page.getByPlaceholder("[search]")).toBeVisible();
  await visit("/practice");
  await expect(page.getByRole("tab").first()).toContainText("[later]");
  await visit("/videos");
  await expect(page.getByRole("region", { name: "[watch]" })).toBeVisible();
  await visit("/chat");
  await expect(page.getByRole("heading", { name: "[examples]" })).toBeVisible();
  await expect(page.getByRole("button", { name: "by the way" })).toBeVisible();
  await visit("/settings");
  await expect(page.locator("#appearance-heading")).toHaveText("[appearance]");
  await expect(page.locator("#guest-account")).toHaveText("[guest]");
  await expect(page.locator("h1")).toHaveText("Settings");
});

test("Russian can be selected independently of the learner's translation language", async ({ page }) => {
  await page.route("**/api/session", route => route.fulfill({ json: {
    user: { id: "learner", email: "learner@example.com", name: "Learner" },
  } }));
  await page.route("**/api/integrations", route => route.fulfill({ json: { integrations: [] } }));
  await page.route("**/api/settings/native-language", route => route.fulfill({ json: {
    nativeLanguage: "uk", languages: [{ code: "uk", name: "Ukrainian" }],
  } }));
  await page.goto("/settings");
  await expect(page.locator("html")).toHaveAttribute("lang", "es");
  await chooseInterfaceLanguage(page, "ru");
  await expect(page.getByRole("heading", { name: "Настройки", exact: true })).toBeVisible();
  await page.reload();
  const picker = page.getByRole("combobox", { name: "Язык интерфейса" });
  await expect(picker).toHaveAttribute("value", "ru");
  await expect(page.getByRole("combobox", { name: "Родной язык" })).toHaveValue("Украинский");
  await expect(page.locator("#interface-language-status")).toBeEmpty();
  await chooseInterfaceLanguage(page, "auto");
  await expect(page.locator("html")).toHaveAttribute("lang", "es");
  await expect(interfaceLanguagePicker(page)).toHaveAttribute("value", "auto");
});

test.describe("Russian browser", () => {
  test.use({ locale: "ru-RU" });

  test("loads the shipped catalog across the site and preserves English exercises", async ({ page }) => {
    await page.route("https://youglish.com/**", route => route.abort());
    await page.goto("/");
    await expect(page.locator("html")).toHaveAttribute("lang", "ru");
    await expect(page.locator("#home-try")).toHaveText("Попробуйте фразу");
    if ((page.viewportSize()?.width ?? 0) < 600) {
      await page.setViewportSize({ width: 320, height: 740 });
      await page.evaluate(() => document.fonts.ready);
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
      expect(await page.locator(".site-primary-link").evaluateAll(links =>
        links.every(link => link.scrollWidth <= link.clientWidth + 1))).toBe(true);
    }
    await expect(page.locator(".home-example strong").first()).toHaveText("did you");
    await expect(page.getByRole("button", { name: "Обратная связь" })).toBeVisible();
    await page.locator(".home-example").first().click();
    await expect(page.locator("#viewerPhrase")).toHaveText("did you");
    await expect(page.locator("#backBtn")).toHaveAccessibleName("Назад");
    await expect(page.locator("#practiceSettingsButton")).toHaveAccessibleName("Настройки тренажёра");
    await expect(page.locator("#playPauseBtn")).toHaveAccessibleName(/Воспроизвести|Пауза/);
    await expect(page.locator("#captionText")).toHaveText("Субтитры появятся во время воспроизведения.");
    await page.locator("#practiceSettingsButton").click();
    await expect(page.locator("#practiceSettings")).toContainText("Примеры");
    await expect(page.locator("#practiceSettings")).toContainText("Акцент");
    await stubCatalog(page);
    await page.goto("/library");
    await expect(page.locator(".phrase-row").first()).toBeVisible();
    await expect(page.locator("h1")).toHaveText("Библиотека");
    await expect(page.getByPlaceholder("Поиск по фразе или звуку")).toBeVisible();
    await page.getByRole("button", { name: "Открыть фильтры и сортировку" }).click();
    const sheet = page.getByRole("dialog", { name: "Фильтры" });
    await expect(sheet.getByRole("button", { name: /^Показать фраз[уы] \(\d+\)$/ })).toBeVisible();
    await page.goto("/practice");
    await expect(page.getByRole("tab").first()).toContainText("К изучению");
    await page.goto("/chat");
    await expect(page.getByRole("heading", { name: "Примеры диалогов" })).toBeVisible();
    await expect(page.getByRole("button", { name: "by the way" })).toBeVisible();
    await page.goto("/videos");
    await expect(page.getByRole("heading", { name: "Видео", exact: true })).toBeVisible();
    await page.goto("/settings");
    const picker = page.getByRole("combobox", { name: "Язык интерфейса" });
    await expect(picker).toHaveText("Автоматически · Русский");
    await chooseInterfaceLanguage(page, "en");
    await expect(page.getByRole("combobox", { name: "Interface language" })).toHaveAttribute("value", "en");
  });
});

test("each language in Settings renders its own menus and keeps the selected language across a real click", async ({ page }) => {
  await page.goto("/settings");
  const picker = interfaceLanguagePicker(page);
  await expect(picker).toBeEnabled();
  await picker.click();
  const list = interfaceLanguageOptions(page);
  await expect(list.getByRole("option", { selected: true })).toHaveAttribute("value", "auto");
  const choices = await list.getByRole("option").evaluateAll(items =>
    items.map(item => (item as HTMLButtonElement).value).filter(value => value !== "auto"));
  await page.keyboard.press("Escape");
  await expect(list).toBeHidden();
  const codes = (await readdir("locales")).filter(name => name.endsWith(".json")).map(name => name.slice(0, -5));
  expect(choices).toEqual(expect.arrayContaining(["de", "en", "es", "fr", "it", "pl", "pt-BR", "ru", "tr", "uk"]));
  expect(choices.toSorted()).toEqual(codes.toSorted());
  for (const code of codes) {
    const labels = JSON.parse(await readFile(`locales/${code}.json`, "utf8"));
    await chooseInterfaceLanguage(page, code);
    await expect(page.locator("html")).toHaveAttribute("lang", code);
    await expect(page.locator("#interface-language-heading")).toHaveText(labels["settings.interfaceLanguage"]);
    await expect(page.locator("#interface-language-status")).toBeEmpty();
    await expect(page.locator(".site-primary-link-label")).toHaveText([
      labels["nav.library"], labels["library.practice"], labels["chat.title"], labels["nav.videos"], labels["nav.settings"],
    ]);
    await expect(page.getByRole("button", { name: labels["feedback.open"], exact: true })).toBeVisible();
  }
  await chooseInterfaceLanguage(page, "uk");
  await page.locator(".site-brand").click();
  await expect(page.locator("html")).toHaveAttribute("lang", "uk");
  await expect(page.locator("#home-try")).toBeVisible();
  await expect(page.locator(".home-example strong").first()).toHaveText("did you");
});

test("keyboard users can dismiss a language choice or commit it and return to the picker", async ({ page }) => {
  await page.goto("/settings");
  const picker = interfaceLanguagePicker(page);
  const list = interfaceLanguageOptions(page);
  await expect(picker).toBeEnabled();
  await expect(picker).toHaveAccessibleName("Idioma de la interfaz");
  await picker.press("Enter");
  await expect(picker).toHaveAttribute("aria-expanded", "true");
  await expect(list).toBeVisible();
  const german = list.locator('button[value="de"]');
  await expect(german).toHaveAttribute("lang", "de");
  await expect(german).toContainText("Deutsch");
  await expect(german.locator("small")).toHaveText(/^de$/i);
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("Escape");
  await expect(list).toBeHidden();
  await expect(picker).toBeFocused();
  await expect(picker).toHaveAttribute("value", "auto");
  await expect(page.locator("html")).toHaveAttribute("lang", "es");
  await picker.press("Enter");
  await expect(list).toBeVisible();
  const next = await list.getByRole("option").nth(1).evaluate(item => (item as HTMLButtonElement).value);
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("Enter");
  await expect(list).toBeHidden();
  await expect(picker).toBeFocused();
  await expect(picker).toHaveAttribute("value", next);
  await expect(page.locator("html")).toHaveAttribute("lang", next);
});

test.describe("long automatic language labels", () => {
  test.use({ locale: "ru-RU", viewport: { width: 320, height: 740 } });

  test("the current language and its menu fit the settings card on narrow screens", async ({ page }) => {
    await page.route("**/api/session", route => route.fulfill({ json: { user: null } }));
    await page.goto("/settings");
    const picker = interfaceLanguagePicker(page);
    await expect(picker).toContainText("Автоматически");
    const section = page.locator('section[aria-labelledby="interface-language-heading"]');
    await picker.click();
    await expect(interfaceLanguageOptions(page)).toBeVisible();
    const fits = await section.evaluate(root => {
      const area = root.getBoundingClientRect();
      return [...root.querySelectorAll('[role="combobox"], [role="listbox"]')].every(el => {
        const rect = el.getBoundingClientRect();
        return rect.left >= area.left - 1 && rect.right <= area.right + 1 && el.scrollWidth <= el.clientWidth;
      });
    });
    expect(fits).toBe(true);
  });
});
