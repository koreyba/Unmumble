import { expect, test } from "@playwright/test";
import { languages, shared, signedIn } from "./helpers/settings";

test("Settings waits for the account before fetching both preferences and protects demo users", async ({ page }) => {
  const session = Promise.withResolvers<void>();
  const preferences = Promise.withResolvers<void>();
  const requests = new Set<string>();
  await page.route("**/api/session", async route => {
    await session.promise;
    await route.fulfill({ json: { user: { id: "demo:play-1", email: "demo@example.org" } } });
  });
  await page.route("**/api/settings/name", route => {
    requests.add("name");
    return route.fulfill({ status: 403 });
  });
  await page.route("**/api/integrations", async route => {
    requests.add("integration");
    await preferences.promise;
    await route.fulfill({ json: { integrations: [{ ...shared, configured: false, source: null }] } });
  });
  await page.route("**/api/settings/native-language", async route => {
    requests.add("language");
    await preferences.promise;
    await route.fulfill({ json: { languages, nativeLanguage: "uk" } });
  });
  await page.goto("/settings", { waitUntil: "domcontentloaded" });
  const skeleton = page.locator(".settings-skeleton");
  try {
    await expect(skeleton).toBeVisible();
    await expect(page.locator(".settings-account, #deepl-key")).toHaveCount(0);
    expect(requests.size).toBe(0);
    session.resolve();
    await expect.poll(() => [...requests].sort()).toEqual(["integration", "language"]);
    await expect(skeleton).toBeVisible();
  } finally {
    session.resolve();
    preferences.resolve();
  }
  await expect(page.getByText(/^This demo account is shared/)).toHaveCount(2);
  await expect(page.getByLabel("What should we call you?")).toHaveCount(0);
  await expect(page.locator("#deepl-key")).toBeVisible();
  await expect(page.locator("#deepl-key")).toHaveAttribute("type", "password");
  await expect(page.locator("#deepl-key")).toHaveAttribute("autocomplete", "new-password");
  expect(requests.has("name")).toBe(false);
});

test("personal key changes refresh languages even after an independent language service failure", async ({ page }) => {
  await signedIn(page);
  const post = Promise.withResolvers<void>();
  const changes: unknown[] = [];
  await page.route("**/api/integrations**", async route => {
    const request = route.request();
    if (request.method() === "GET") return route.fallback();
    if (request.method() === "POST") {
      changes.push(request.postDataJSON());
      await post.promise;
      return route.fulfill({ json: {} });
    }
    changes.push([request.method(), new URL(request.url()).search]);
    return route.fulfill({ json: { integrations: [shared] } });
  });
  await page.route("**/api/settings/native-language", route => {
    if (!changes.length) return route.fallback();
    if (changes.length === 1) return route.fulfill({ status: 503, json: { error: "Languages offline" } });
    return route.fulfill({ json: { languages, nativeLanguage: "de" } });
  });
  await page.goto("/settings");
  const language = page.getByRole("combobox", { name: "Native language" });
  const section = page.getByRole("region", { name: "DeepL" });
  const key = section.locator("#deepl-key");
  const connect = section.getByText("Connect a personal key");
  await expect(language).toHaveValue("Ukrainian");
  await connect.click();
  await key.fill("  sample  ");
  await key.press("Enter");
  try {
    await expect(key).toBeDisabled();
    await expect(language).toBeDisabled();
    await expect.poll(() => changes).toEqual([{ provider: "deepl", key: "sample" }]);
  } finally {
    post.resolve();
  }
  await expect(section.getByRole("status")).toContainText("Personal key saved");
  await expect(key).toHaveValue("");
  await expect(page.getByRole("alert")).toHaveText("Languages offline");
  await expect(language).toBeDisabled();
  await section.getByRole("button", { name: "Delete", exact: true }).click();
  await expect(section.getByRole("status")).toContainText("The shared beta key is now active.");
  await expect(connect).toBeVisible();
  await expect(language).toBeEnabled();
  await expect(language).toHaveValue("German");
  await expect(page.getByRole("alert")).toHaveCount(0);
  expect(changes).toEqual([{ provider: "deepl", key: "sample" }, ["DELETE", "?provider=deepl"]]);
});

test("classic settings lock key actions while saving a language and preserve the draft", async ({ page }) => {
  await signedIn(page);
  const save = Promise.withResolvers<void>();
  await page.route("**/api/settings/native-language", async route => {
    if (route.request().method() !== "PUT") return route.fallback();
    await save.promise;
    return route.fulfill({ json: { nativeLanguage: "de" } });
  });
  await page.route("**/api/integrations", route => route.fulfill({
    json: { integrations: [{ ...shared, source: "integrations" }] },
  }));
  await page.goto("/settings?view=classic");
  const key = page.getByPlaceholder("Enter a replacement key");
  await key.fill("sample");
  const replace = page.getByRole("button", { name: "Replace key" });
  const remove = page.getByRole("button", { name: "Delete", exact: true });
  await expect(replace).toBeEnabled();
  await page.getByRole("combobox", { name: "Native language" }).click();
  await page.getByRole("option", { name: "German DE" }).click();
  try {
    await expect(replace).toBeDisabled();
    await expect(remove).toBeDisabled();
  } finally {
    save.resolve();
  }
  await expect(page.getByText("Native language saved.")).toBeVisible();
  await expect(replace).toBeEnabled();
  await expect(remove).toBeEnabled();
  await expect(key).toHaveValue("sample");
});
