import { expect, type Page } from "@playwright/test";
import { test, write, timeZone } from "./fixture";

const course = (page: Page) => page.locator(".course-switch [role=combobox]");
async function add(page: Page, word: string) {
  await page.getByRole("searchbox").fill(word);
  return write(page, "POST", "/api/phrases", () =>
    page.getByRole("button", { name: "Add phrase", exact: true }).click());
}

test("English → German → English keeps identical spellings, reviews and translations independent", async ({ app, page }) => {
  await page.goto("/practice");
  await expect(course(page)).toHaveAttribute("value", "en");
  const english = await add(page, "Gift");
  const enTab = await page.context().newPage();
  await enTab.goto("/practice?tab=to_learn");
  await expect(enTab.locator(".phrase-row__text")).toHaveText("Gift");
  await course(page).click();
  await expect(page.getByRole("option", { name: "English EN" })).toHaveAttribute("aria-selected", "true");
  await page.getByRole("option", { name: "Deutsch DE" }).click();
  await expect(course(page)).toHaveAttribute("value", "de");
  await expect(page.getByRole("link", { name: "Library" })).toHaveCount(0);
  await expect(page.locator(".phrase-row")).toHaveCount(0);
  const german = await add(page, "Gift");
  expect(german.id).not.toEqual(english.id);
  await expect(page.locator(".phrase-row__text")).toHaveText("Gift");
  await page.locator(".phrase-row").getByRole("button", { name: "Options" }).click();
  await write(page, "PATCH", "/api/phrases", () => page.getByRole("button", { name: "Move to Learning Now" }).click());
  await page.getByRole("tab", { name: /^Review/ }).click();
  await write(page, "POST", "/api/practice-memory", () =>
    page.getByRole("button", { name: "Add to review: Gift" }).click());
  // An English document already open in another tab must still write to English.
  await add(enTab, "present");
  await enTab.locator(".phrase-row__play").first().click();
  await expect(enTab).toHaveURL(/\/trainer\?.*study=en/);
  await enTab.close();
  expect(app.provider.sources).toEqual(["EN", "DE", "EN"]);
  const progress = async (study: string) => {
    const result = await page.request.get("/api/progress", { params: { timeZone, milestones: "2", study } });
    return (await result.json()).personal;
  };
  expect(await progress("de")).toMatchObject({ practice: 1, practicedToday: true });
  expect(await progress("en")).toMatchObject({ practice: 0, practicedToday: false });
  await page.reload();
  await expect(course(page)).toHaveAttribute("value", "de");
  await page.goto("/settings");
  const learning = page.getByRole("main").getByRole("combobox", { name: "Learning language" });
  await expect(learning).toHaveText("Deutsch");
  await learning.click();
  await page.getByRole("option", { name: "English EN" }).click();
  await expect(course(page)).toHaveAttribute("value", "en");
  await expect(page.locator(".phrase-row__text")).toHaveCount(2);
  await expect(page.getByRole("link", { name: "Library" })).toBeVisible();
  expect((await page.request.get("/api/phrases?study=fr")).status()).toBe(400);
  expect((await page.request.get("/api/phrases?study=de&study=en")).status()).toBe(400);
});

test("German settings keep native language options usable while the translation catalog is offline", async ({ page }) => {
  const url = "/api/settings/native-language?study=de";
  await page.addInitScript(() => localStorage.setItem("unmumble.study", "de"));
  const request = page.waitForResponse(r => r.url().endsWith(url));
  await page.goto("/settings");
  const response = await request;
  expect(response.ok()).toBe(true);
  const { languages } = await response.json() as { languages: { code: string; speechOnly?: boolean }[] };
  expect(languages.some(language => language.code === "en-US")).toBe(true);
  expect(languages.some(language => language.code === "de")).toBe(false);
  expect(languages.find(language => language.code === "ru")).toBeDefined();
  expect(languages.some(language => language.speechOnly)).toBe(false);
  const save = (nativeLanguage: string) => page.request.put(url, {
    headers: { Origin: new URL(response.url()).origin }, data: { nativeLanguage },
  });
  expect((await save("de")).status()).toBe(400);
  expect((await save("en-US")).ok()).toBe(true);
});

test("deep links keep the right course when navigating back to practice without changing other tabs", async ({ app, page }) => {
  const created = await page.request.post("/api/ai/chats?study=de", { headers: { origin: app.origin }, data: {} });
  expect(created.status()).toBe(201);
  const { chat } = await created.json();
  await page.goto(`/chat?chat=${chat.id}&study=de`);
  await expect(page.getByLabel(/^Conversation:/)).toBeVisible();
  await expect(course(page)).toHaveAttribute("value", "de");
  await expect(page).toHaveURL(new RegExp(`chat=${chat.id}&study=de`));
  await page.goto("/practice");
  await expect(course(page)).toHaveAttribute("value", "de");
  await page.goto("/trainer?phrase=hello&study=en");
  await page.locator(".site-primary-links a[href='/practice']").click();
  await expect(course(page)).toHaveAttribute("value", "en");
  await page.goto("/trainer?phrase=Hallo&study=de");
  await page.locator(".site-primary-links a[href='/practice']").click();
  await expect(course(page)).toHaveAttribute("value", "de");
  const other = await page.context().newPage();
  await other.goto("/practice");
  await expect(course(other)).toHaveAttribute("value", "en");
  await other.close();
});
