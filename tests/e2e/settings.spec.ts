import { expect, test, type Page } from "@playwright/test";

const learner = { id: "learner", email: "learner@example.com" };
const languages = [{ code: "de", name: "German" }, { code: "uk", name: "Ukrainian" }];
const shared = { provider: "deepl", label: "DeepL", configured: true, source: "default" };

async function signedIn(page: Page) {
  await page.route("**/api/session", route => route.fulfill({ json: { user: learner } }));
  await page.route("**/api/integrations", route => route.fulfill({ json: { integrations: [shared] } }));
  await page.route("**/api/settings/native-language", route => route.fulfill({
    json: { nativeLanguage: "uk", languages },
  }));
  await page.route("**/api/settings/name", route => route.fulfill({ json: { accountId: learner.id, name: "Anna" } }));
}

test("the learner edits or clears the AI name in Account, including after a failed save", async ({ page, isMobile }) => {
  await signedIn(page);
  if (isMobile) await page.setViewportSize({ width: 320, height: 640 });
  let name = "Anna";
  let failed = true;
  await page.route("**/api/settings/name", route => {
    const request = route.request();
    if (request.method() === "PUT") {
      expect(request.postDataJSON().accountId).toBe(learner.id);
      if (failed) return route.fulfill({ status: 503, json: {} });
      name = request.postDataJSON().name.trim();
    }
    return route.fulfill({ json: { accountId: learner.id, name } });
  });
  await page.goto("/settings");
  const account = page.getByRole("region", { name: "Account", exact: true });
  const field = account.getByLabel("What should we call you?");
  const save = account.getByRole("button", { name: "Save", exact: true });
  await expect(field).toHaveValue("Anna");
  await expect(save).toBeDisabled();
  await field.fill("  Аня  ");
  await field.press("Enter");
  await expect(account.getByRole("alert")).toHaveText("Could not save your name.");
  await expect(field).toHaveValue("  Аня  ");
  failed = false;
  await save.click();
  await expect(field).toHaveValue("Аня");
  await expect(account.getByRole("status")).toContainText("Name saved");
  await page.reload();
  await expect(field).toHaveValue("Аня");
  await field.clear();
  await save.click();
  await expect(save).toBeDisabled();
  await expect.poll(() => name).toBe("");
  await page.getByRole("combobox", { name: "Interface language" }).selectOption("ru");
  await expect(page.getByLabel("Как к вам обращаться?")).toHaveValue("");
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});

test("a stale profile stays hidden and the learner can retry and correct invalid input", async ({ page }) => {
  await signedIn(page);
  await page.route("**/api/settings/name", route => route.fulfill({
    json: { accountId: "other", name: "Other name" },
  }), { times: 1 });
  await page.goto("/settings");
  const account = page.getByRole("region", { name: "Account", exact: true });
  await expect(account.getByRole("alert")).toContainText("Could not load your name.");
  await expect(page.locator('input[value="Other name"]')).toHaveCount(0);
  await account.getByRole("button", { name: "Retry" }).click();
  const field = account.getByLabel("What should we call you?");
  await expect(field).toHaveValue("Anna");
  await field.fill(learner.email);
  await field.press("Enter");
  await expect(account.getByRole("alert")).toContainText("Enter a first name");
  await field.fill("Ana");
  await expect(account.getByRole("alert")).toHaveCount(0);
});

test("language controls stay together and the account and guides remain reachable", async ({ page, isMobile }) => {
  await signedIn(page);
  if (isMobile) await page.setViewportSize({ width: 320, height: 640 });
  await page.goto("/settings");
  const language = page.getByRole("region", { name: "Languages & translation" });
  const appearance = page.getByRole("region", { name: "Appearance" });
  const account = page.getByRole("region", { name: "Account", exact: true });
  const tools = page.getByRole("region", { name: "Apps & guides" });
  await expect(language.getByRole("combobox")).toHaveCount(2);
  await expect(language.getByText("Saved translations keep their current language.")).toBeVisible();
  await expect(language.getByText("Connect a personal key")).toBeVisible();
  await expect(appearance.getByRole("button", { pressed: true })).toHaveText("System");
  await expect(account).toContainText(learner.email);
  await expect(account.getByRole("link", { name: "Delete account" })).toHaveAttribute("href", "/delete-account");
  await expect(tools.getByRole("link", { name: "Practice tour" })).toHaveAttribute("href", "/practice?tour=1");

  const first = (await language.boundingBox())!;
  const second = (await account.boundingBox())!;
  if (isMobile) {
    expect(second.y).toBeGreaterThan(first.y + first.height);
  } else {
    expect(second.x).toBeGreaterThan(first.x + first.width);
  }
  await language.getByText("Connect a personal key").click();
  const save = language.getByRole("button", { name: "Save key" });
  await expect(save).toBeInViewport({ ratio: 1 });
  if (isMobile) {
    const nav = (await page.getByRole("navigation", { name: "Primary navigation" }).boundingBox())!;
    await expect.poll(() => save.evaluate(el => el.getBoundingClientRect().bottom)).toBeLessThan(nav.y);
  }
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});

test("Account keeps sign out away from deletion and returns to the guest header", async ({ page, isMobile }) => {
  await signedIn(page);
  if (isMobile) await page.setViewportSize({ width: 320, height: 640 });
  const calls: string[] = [];
  await page.route("**/api/logout", route => {
    calls.push(route.request().method());
    return route.fulfill({ json: {} });
  });
  await page.route("**/api/session", route => calls.length
    ? route.fulfill({ json: { user: null } })
    : route.fallback());
  await page.goto("/settings");
  const account = page.getByRole("region", { name: "Account", exact: true });
  const signOut = account.getByRole("link", { name: "Sign out", exact: true });
  await expect(signOut).toHaveAttribute("href", "/logout");
  await expect(signOut).toHaveText("Sign out");
  const exit = (await signOut.boundingBox())!;
  const deletion = (await account.getByRole("link", { name: "Delete account" }).boundingBox())!;
  expect(exit.height).toBeGreaterThanOrEqual(44);
  expect(deletion.y - (exit.y + exit.height)).toBeGreaterThan(100);
  expect(calls).toEqual([]);

  await signOut.click();
  await expect(page).toHaveURL("/");
  await expect(page.locator(".site-account").getByRole("link", { name: "Sign in with Google" })).toBeVisible();
  expect(calls).toEqual(["POST"]);
});

test("guest settings keep sign-in, demo and privacy available without loading private preferences", async ({ page }) => {
  const requests: string[] = [];
  await page.route("**/api/session", route => route.fulfill({ json: { user: null } }));
  await page.route(/\/api\/(integrations|settings\/(name|native-language)|subscription)/, route => {
    requests.push(route.request().url());
    return route.fulfill({ status: 401 });
  });
  await page.route("**/api/demo-access", route => route.fulfill({ status: 403 }));
  await page.goto("/integrations");
  const guest = page.getByRole("region", { name: "Guest account" });
  await expect(guest.getByRole("link", { name: "Sign in with Google" })).toHaveAttribute("href", "/login?returnTo=%2Fsettings");
  await expect(page.locator(".site-account").getByRole("link", { name: "Sign in with Google" })).toBeVisible();
  await expect(page.locator("a[href='/logout']")).toHaveCount(0);
  await expect(guest.getByRole("link", { name: "Privacy policy" })).toHaveAttribute("href", "/privacy");
  await expect(page.getByRole("combobox", { name: "Interface language" })).toBeEnabled();
  await expect(page.getByRole("combobox", { name: "Native Language" })).toHaveCount(0);
  await expect(page.locator("#deepl-key, a[href*='tour=1']")).toHaveCount(0);
  await guest.getByText("Demo access").click();
  const code = guest.getByLabel("Access code");
  await code.fill("invalid");
  await guest.getByRole("button", { name: "Open demo" }).click();
  await expect(guest.getByRole("alert")).toContainText("Check your code");
  await expect(code).toHaveValue("");
  expect(requests).toEqual([]);
});

test("localized and English searches pick the same code and leave the interface language alone", async ({ page }) => {
  await signedIn(page);
  let saved = "";
  await page.route("**/api/settings/native-language", route => {
    if (route.request().method() === "GET") return route.fallback();
    saved = route.request().postDataJSON().nativeLanguage;
    return route.fulfill({ json: { nativeLanguage: saved } });
  });
  await page.goto("/settings");
  await page.getByRole("combobox", { name: "Interface language" }).selectOption("ru");
  const field = page.getByRole("combobox", { name: "Родной язык" });
  await expect(field).toHaveValue("Украинский");
  await field.click();
  for (const search of ["нем", "german", "de"]) {
    await field.fill(search);
    await expect(page.getByRole("listbox").getByRole("option")).toHaveAccessibleName("Немецкий DE");
  }
  await field.press("Enter");
  await expect(field).toHaveValue("Немецкий");
  await expect(page.getByRole("combobox", { name: "Язык интерфейса" })).toHaveValue("ru");
  expect(saved).toBe("de");
});

test("save failures stay by their fields and a successful key retry clears the input", async ({ page }) => {
  await signedIn(page);
  let failed = true;
  await page.route("**/api/settings/native-language", route => route.request().method() === "PUT"
    ? route.fulfill({ status: 502, json: {} }) : route.fallback());
  await page.route("**/api/integrations", route => {
    if (route.request().method() === "GET") return route.fallback();
    return route.fulfill({ status: failed ? 500 : 200, json: {} });
  });
  await page.goto("/settings");
  const native = page.getByRole("region", { name: "Native language" });
  const key = page.getByRole("region", { name: "DeepL" });
  await native.getByRole("combobox").click();
  await page.getByRole("option", { name: "German DE" }).click();
  await expect(native.getByRole("alert")).toHaveText("Could not save native language.");
  await expect(native.getByRole("combobox")).toHaveValue("Ukrainian");
  await key.getByText("Connect a personal key").click();
  const input = key.getByLabel("Personal DeepL API key");
  await input.fill("example");
  await input.press("Enter");
  await expect(key.getByRole("alert")).toHaveText("Could not save the API key.");
  await expect(native.getByRole("alert")).toBeVisible();
  failed = false;
  await key.getByRole("button", { name: "Save key" }).click();
  await expect(key.getByRole("status")).toContainText("Personal key saved");
  await expect(key.getByRole("alert")).toHaveCount(0);
  await expect(key.locator('input[type="password"]')).toHaveValue("");
});

test("the open language list stays above the phone navigation as the keyboard opens", async ({ page, isMobile }) => {
  test.skip(!isMobile, "The desktop layout has no bottom navigation.");
  await signedIn(page);
  await page.route("**/api/settings/native-language", route => route.fulfill({
    json: { nativeLanguage: "uk", languages: [...languages, { code: "en", name: "English" }, { code: "ru", name: "Russian" }] },
  }));
  await page.goto("/settings");
  await page.getByRole("combobox", { name: "Interface language" }).selectOption("tr");
  const field = page.getByRole("combobox", { name: "Ana dil" });
  await field.click();
  await page.setViewportSize({ width: 390, height: 480 });
  const list = page.getByRole("listbox");
  await expect.poll(() => list.evaluate(el => el.getBoundingClientRect().bottom
    <= document.querySelector(".site-primary-links")!.getBoundingClientRect().top)).toBe(true);
  await expect(field).toBeInViewport({ ratio: 1 });
  await field.fill("ingilizce");
  await expect(list.getByRole("option")).toHaveAccessibleName("İngilizce EN");
});
