import { expect, test } from "@playwright/test";

test("language keyboard navigation keeps the active option visible", async ({ page }) => {
  await page.route("**/api/session", (route) => route.fulfill({ json: {
    user: { id: "user-1", email: "learner@example.com", name: "Learner" },
  } }));
  await page.route("**/api/integrations", (route) => route.fulfill({ json: {
    integrations: [{ provider: "deepl", label: "DeepL", configured: true, source: "default" }],
  } }));
  await page.route("**/api/settings/native-language", (route) => route.fulfill({ json: {
    nativeLanguage: "lang-0",
    languages: Array.from({ length: 30 }, (_, index) => ({ code: `lang-${index}`, name: `Language ${index}` })),
  } }));

  await page.goto("/settings");
  const search = page.getByRole("combobox", { name: "Native Language" });
  await expect(search).toBeEnabled();
  await search.click();
  for (let index = 0; index < 15; index += 1) await search.press("ArrowDown");
  await expect(page.getByRole("option", { name: "Language 15 LANG-15", exact: true })).toHaveClass("active");
  await expect.poll(() => page.locator(".native-language-options").evaluate((list) => {
    const active = list.querySelector(".active")!.getBoundingClientRect();
    const bounds = list.getBoundingClientRect();
    return active.top >= bounds.top && active.bottom <= bounds.bottom;
  })).toBe(true);
});

test("Settings searches DeepL languages and saves the native language", async ({ page }) => {
  let nativeLanguage = "ru";
  let languagesAvailable = true;
  await page.route("**/api/session", (route) => route.fulfill({
    contentType: "application/json",
    body: JSON.stringify({ user: { id: "user-1", email: "learner@example.com", name: "Learner" } }),
  }));
  await page.route("**/api/integrations", (route) => route.fulfill({
    contentType: "application/json",
    body: JSON.stringify({ integrations: [{ provider: "deepl", label: "DeepL", configured: true, source: "default" }] }),
  }));
  await page.route("**/api/settings/native-language", (route) => {
    if (route.request().method() === "PUT") {
      nativeLanguage = route.request().postDataJSON().nativeLanguage;
      return route.fulfill({ contentType: "application/json", body: JSON.stringify({ nativeLanguage }) });
    }
    return route.fulfill({
      contentType: "application/json",
      body: JSON.stringify({ nativeLanguage, languages: languagesAvailable ? [
        { code: "am", name: "Amharic", speechOnly: true },
        { code: "de", name: "German" },
        { code: "ru", name: "Russian" },
        { code: "uk", name: "Ukrainian" },
      ] : [] }),
    });
  });

  await page.goto("/settings");
  const search = page.getByRole("combobox", { name: "Native Language" });
  await expect(search).toHaveValue("Russian");
  await search.click();
  await page.getByRole("option", { name: /Amharic · Chat and dictation/ }).click();
  const unavailable = page.getByText("Translation is unavailable for this language.");
  await expect(unavailable).toBeVisible();
  await page.reload();
  await expect(search).toHaveValue("Amharic");
  await expect(unavailable).toBeVisible();
  await search.click();
  await search.fill("uk");
  await expect(page.getByRole("listbox", { name: "Native languages" }).getByRole("option")).toHaveCount(1);
  await page.getByRole("option", { name: "Ukrainian UK" }).click();
  await expect(search).toHaveValue("Ukrainian");
  await expect(unavailable).toBeHidden();
  await expect(page.getByText("Native language saved.")).toBeVisible();
  expect(nativeLanguage).toBe("uk");
  await search.click();
  await search.fill("de");
  await search.press("Escape");
  await expect(search).toBeFocused();
  await expect(search).toHaveValue("Ukrainian");
  await search.click();
  await expect(page.getByRole("listbox")).toBeVisible();
  await search.fill("de");
  await search.press("Shift+Tab");
  await expect(page.getByRole("listbox", { name: "Native languages" })).toHaveCount(0);
  await expect(search).toHaveValue("Ukrainian");
  languagesAvailable = false;
  await page.reload();
  await expect(search).toHaveValue("uk");
  await expect(search).toBeDisabled();
  await expect(page.getByText("DeepL languages are temporarily unavailable.")).toBeVisible();
});

test("Removing the only DeepL key keeps speech languages available", async ({ page }) => {
  let keyConfigured = true;
  await page.route("**/api/session", (route) => route.fulfill({
    contentType: "application/json",
    body: JSON.stringify({ user: { id: "user-1", email: "learner@example.com", name: "Learner" } }),
  }));
  await page.route("**/api/integrations**", (route) => {
    if (route.request().method() === "DELETE") keyConfigured = false;
    return route.fulfill({
      contentType: "application/json",
      body: JSON.stringify({ integrations: [{ provider: "deepl", label: "DeepL", configured: keyConfigured, source: keyConfigured ? "integrations" : null }] }),
    });
  });
  await page.route("**/api/settings/native-language", (route) => route.fulfill({
    contentType: "application/json",
    body: JSON.stringify({ nativeLanguage: "ru", languages: [{ code: "ru", name: "Russian" }, { code: "de", name: "German" }] }),
  }));

  await page.goto("/settings");
  const search = page.getByRole("combobox", { name: "Native Language" });
  await expect(search).toBeEnabled();
  await page.getByText("Manage personal key").click();
  const deleted = page.waitForResponse(response => response.request().method() === "DELETE"
    && response.url().endsWith("/api/integrations?provider=deepl"));
  const refreshed = page.waitForResponse(response => !keyConfigured && response.url().endsWith("/api/settings/native-language"));
  await page.getByRole("button", { name: "Delete" }).click();
  expect((await deleted).ok()).toBe(true);
  expect((await refreshed).ok()).toBe(true);
  await expect(page.getByText("The key saved on this page was deleted.")).toBeVisible();
  await expect(search).toBeEnabled();
  await search.click();
  await expect(page.getByRole("option", { name: "German DE" })).toBeVisible();
});

test("focus settings keeps an optional key out of the way when changing language", async ({ page }) => {
  await page.route("**/api/session", route => route.fulfill({ json: {
    user: { id: "user-1", email: "learner@example.com", name: "Learner" },
  } }));
  await page.route("**/api/integrations", route => route.fulfill({ json: {
    integrations: [{ provider: "deepl", label: "DeepL", configured: true, source: "default" }],
  } }));
  await page.route("**/api/settings/native-language", route => route.fulfill({ json: {
    nativeLanguage: route.request().method() === "PUT" ? route.request().postDataJSON().nativeLanguage : "ru",
    languages: [{ code: "de", name: "German" }, { code: "ru", name: "Russian" }],
  } }));
  await page.goto("/settings");
  const language = page.getByRole("combobox", { name: "Native Language" });
  await expect(language).toHaveValue("Russian");
  await language.click();
  await page.getByRole("option", { name: "German DE" }).click();
  await expect(language).toHaveValue("German");
  await expect(page.getByText(/Native language saved/)).toBeVisible();
  await expect(page.locator("#deepl-key")).toBeHidden();
  await page.getByText("Connect a personal key").click();
  await expect(page.locator("#deepl-key")).toBeVisible();
});
