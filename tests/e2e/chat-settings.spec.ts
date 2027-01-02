import { expect, test } from "@playwright/test";
import { learner, signedIn } from "./helpers/settings";

test("chat customization persists the toggle, handles a failed save and fits narrow screens", async ({ page, isMobile }) => {
  await signedIn(page);
  if (isMobile) await page.setViewportSize({ width: 320, height: 640 });
  let mixEnglish = true;
  let failed = true;
  await page.route("**/api/settings/chat", route => {
    const request = route.request();
    if (request.method() === "PATCH") {
      expect(request.postDataJSON()).toEqual({ accountId: learner.id, patch: { mixEnglish: !mixEnglish } });
      if (failed) return route.fulfill({ status: 503, json: {} });
      mixEnglish = !mixEnglish;
    }
    return route.fulfill({ json: { accountId: learner.id, settings: { mixEnglish, englishLevel: null } } });
  });
  await page.goto("/settings");
  await page.getByRole("link", { name: "Customize chat" }).click();
  await expect(page).toHaveURL(/\/settings\?section=chat$/);
  const toggle = page.getByRole("switch", { name: "Mix in the language I’m learning" });
  await expect(toggle).toBeChecked();
  await expect(page.getByText(/When replying in another language/)).toBeVisible();
  await toggle.click();
  await expect(page.getByRole("alert")).toContainText("Could not save");
  await expect(toggle).toBeChecked();
  failed = false;
  await toggle.click();
  await expect(page.locator("output.settings-saved")).toBeVisible();
  await expect(toggle).not.toBeChecked();
  await expect(page.getByRole("alert")).toHaveCount(0);
  await page.reload();
  await expect(toggle).not.toBeChecked();
  await toggle.press("Space");
  await expect(page.locator("output.settings-saved")).toBeVisible();
  await expect(toggle).toBeChecked();
  expect(mixEnglish).toBe(true);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.locator("main").getByRole("link", { name: "Settings" }).click();
  await expect(page.getByText("For chat greetings, dictation and new translations.")).toBeVisible();
  await expect(page.getByRole("combobox", { name: "Native Language" })).toHaveValue("Ukrainian");
});

test("levels apply independently from mixing, survive reload and can be cleared", async ({ page, isMobile }) => {
  await signedIn(page);
  if (isMobile) await page.setViewportSize({ width: 320, height: 640 });
  let englishLevel: string | null = null;
  let failed = false;
  await page.route("**/api/settings/chat", route => {
    const req = route.request();
    if (req.method() === "PATCH") {
      const body = req.postDataJSON();
      expect(body.accountId).toBe(learner.id);
      expect(Object.keys(body.patch)).toEqual(["englishLevel"]);
      if (failed) return route.fulfill({ status: 503, json: {} });
      englishLevel = body.patch.englishLevel;
    }
    return route.fulfill({ json: { accountId: learner.id, settings: { mixEnglish: false, englishLevel } } });
  });
  await page.goto("/settings?section=chat");
  const level = page.getByRole("combobox", { name: "Language level" });
  await expect(level).toHaveValue("");
  await expect(level.getByRole("option")).toHaveCount(7);
  for (const value of ["A1", "A2", "B1", "B2", "C1", "C2"]) {
    await level.selectOption(value);
    await expect(level).toHaveValue(value);
    await expect(page.locator("output.settings-saved")).toBeVisible();
    expect(englishLevel).toBe(value);
  }
  await page.reload();
  await expect(level).toHaveValue("C2");
  failed = true;
  await level.selectOption("B1");
  await expect(page.getByRole("alert")).toContainText("Could not save");
  await expect(level).toHaveValue("C2");
  failed = false;
  await level.selectOption("");
  await expect(page.locator("output.settings-saved")).toBeVisible();
  expect(englishLevel).toBeNull();
  await expect(page.getByRole("switch", { name: "Mix in the language I’m learning" })).not.toBeChecked();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});

test("switching courses keeps chat settings open and waits for queued changes", async ({ page }) => {
  await signedIn(page);
  const values = {
    en: { mixEnglish: false, englishLevel: "C1" },
    de: { mixEnglish: true, englishLevel: "A2" },
  };
  const { promise: blocked, resolve: release } = Promise.withResolvers<void>();
  const patches: unknown[] = [];
  await page.route(/\/api\/settings\/chat(?:\?.*)?$/, async route => {
    const req = route.request();
    const query = new URL(req.url()).searchParams;
    const key = query.get("study") ?? "en";
    if (key !== "de" && key !== "en") throw new Error("Unexpected course");
    if (req.method() === "PATCH") {
      expect(key).toBe("de");
      const { accountId, patch } = req.postDataJSON();
      expect(accountId).toBe(learner.id);
      patches.push(patch);
      if (patches.length === 1) await blocked;
      Object.assign(values[key], patch);
    }
    return route.fulfill({ json: { accountId: learner.id, settings: values[key] } });
  });
  await page.goto("/settings?section=chat");
  const picker = page.locator(".course-switch [role=combobox]");
  const level = page.getByRole("combobox", { name: "Language level" });
  const toggle = page.getByRole("switch", { name: "Mix in the language I’m learning" });
  await expect(level).toHaveValue("C1");
  await expect(toggle).not.toBeChecked();
  for (const target of ["de", "en", "de"] as const) {
    await picker.click();
    await page.locator(`.course-switch [role=option][value="${target}"]`).click();
    await expect(picker).toHaveAttribute("value", target);
    await expect(page).toHaveURL("/settings?section=chat");
    await expect(level).toHaveValue(values[target].englishLevel);
    await expect(toggle).toBeChecked({ checked: values[target].mixEnglish });
    await expect(page.locator("main")).not.toContainText("English");
    if (target === "de" && values.de.englishLevel === "A2") {
      try {
        await level.selectOption("B1");
        await expect(picker).toBeDisabled();
        await level.selectOption("B2");
        await toggle.click();
        await expect.poll(() => patches.length).toBe(1);
        await expect(picker).toBeDisabled();
      } finally {
        release();
      }
      await expect(page.locator("output.settings-saved")).toBeVisible();
      await expect(picker).toBeEnabled();
      expect(patches).toEqual([{ englishLevel: "B1" }, { englishLevel: "B2", mixEnglish: false }]);
      expect(values.de).toEqual({ englishLevel: "B2", mixEnglish: false });
    }
  }
});

test("wrong account data stays hidden until a successful retry", async ({ page }) => {
  await signedIn(page);
  let accountId = "other";
  await page.route("**/api/settings/chat", route =>
    route.fulfill({ json: { accountId, settings: { mixEnglish: true, englishLevel: null } } }));
  await page.goto("/settings?section=chat");
  await expect(page.getByRole("alert")).toContainText("Could not load chat settings");
  await expect(page.getByRole("switch")).toHaveCount(0);
  accountId = learner.id;
  await page.getByRole("button", { name: "Retry" }).click();
  await expect(page.getByRole("switch")).toBeChecked();
});

test("guest and demo sessions never load private chat settings", async ({ page }) => {
  await signedIn(page);
  const requests: string[] = [];
  await page.route("**/api/settings/chat", route => {
    requests.push(route.request().method());
    return route.abort();
  });
  for (const user of [null, { ...learner, id: "demo:shared" }]) {
    await page.route("**/api/session", route => route.fulfill({ json: { user } }));
    await page.goto("/settings?section=chat");
    await expect(page.getByRole("combobox", { name: "Interface language" })).toBeVisible();
    await expect(page.getByRole("link", { name: "Customize chat" })).toHaveCount(0);
  }
  expect(requests).toEqual([]);
});

test("returning to Settings while B1 is saving preserves keyboard focus, B2 and the toggle", async ({ page }) => {
  await signedIn(page);
  const settings = { mixEnglish: true, englishLevel: null };
  let release!: () => void;
  const blocked = new Promise<void>(resolve => { release = resolve; });
  const patches: unknown[] = [];
  await page.route("**/api/settings/chat", async route => {
    const req = route.request();
    if (req.method() === "PATCH") {
      const { patch } = req.postDataJSON();
      patches.push(patch);
      if (patches.length === 1) await blocked;
      Object.assign(settings, patch);
    }
    await route.fulfill({ json: { accountId: learner.id, settings } });
  });
  await page.goto("/settings?section=chat");
  const level = page.getByRole("combobox", { name: "Language level" });
  await level.focus();
  try {
    await page.keyboard.type("b2");
    await expect(level).toBeFocused();
    await expect(level).toHaveValue("B2");
    await page.getByRole("switch", { name: "Mix in the language I’m learning" }).press("Space");
    await expect.poll(() => patches.length).toBe(1);
    await expect(page.locator(".course-switch [role=combobox]")).toBeDisabled();
    await page.locator("main").getByRole("link", { name: "Settings" }).click();
    await expect(page).toHaveURL(/settings\?section=chat$/);
  } finally {
    release();
  }
  await expect(page).toHaveURL(/\/settings$/);
  expect(patches).toEqual([{ englishLevel: "B1" }, { englishLevel: "B2", mixEnglish: false }]);
  expect(settings).toEqual({ englishLevel: "B2", mixEnglish: false });
});

test("a session change during a save discards pending edits and reloads the new account", async ({ page }) => {
  await signedIn(page);
  let user = learner;
  let writes = 0;
  await page.route("**/api/session", route => route.fulfill({ json: { user } }));
  await page.route("**/api/settings/chat", route => {
    if (route.request().method() === "PATCH") {
      writes++;
      user = { id: "another", email: "another@example.com" };
      return route.fulfill({ status: 409, json: {} });
    }
    const settings = { mixEnglish: true, englishLevel: user === learner ? "B1" : "C2" };
    return route.fulfill({ json: { accountId: user.id, settings } });
  });
  await page.goto("/settings?section=chat");
  const level = page.getByRole("combobox", { name: "Language level" });
  await expect(level).toHaveValue("B1");
  await page.getByRole("switch", { name: "Mix in the language I’m learning" }).click();
  await expect(level).toHaveValue("C2");
  await expect(page.getByRole("switch", { name: "Mix in the language I’m learning" })).toBeChecked();
  expect(writes).toBe(1);
});
