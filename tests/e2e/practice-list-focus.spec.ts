import { expect, test } from "@playwright/test";
import { catalogFixture, stubCatalog } from "./helpers/catalog";

test("the first visit suggests real phrases without saving them, then keeps the focused navigation", async ({ page, isMobile }) => {
  const suggested = {
    ...catalogFixture[0],
    analysis: { ...catalogFixture[0].analysis, kind: "stack" },
  };
  await page.route("**/api/catalog", route => route.fulfill({ json: { cards: [suggested] } }));
  await page.route("https://youglish.com/public/emb/widget.js", route => route.fulfill({
    contentType: "application/javascript", body: "",
  }));
  await page.goto("/practice");
  await expect(page.getByText("Pick your first phrase")).toBeVisible();
  await expect(page.getByRole("tab", { selected: true })).toContainText("Learning Now");
  await expect(page.locator(".phrase-row--practice")).toHaveCount(0);
  const nav = page.getByRole("navigation", { name: "Primary navigation" });
  await expect(nav.getByRole("link", { name: "Practice" })).toHaveAttribute("aria-current", "page");
  const box = (await nav.boundingBox())!;
  if (isMobile) expect(box.y + box.height).toBeCloseTo(page.viewportSize()!.height, 0);
  else expect(box.y).toBeLessThan(80);

  await page.getByRole("button", { name: "Add to Learn" }).click();
  await expect(page.locator(".phrase-row--practice")).toHaveCount(1);
  await expect(page.getByRole("tab", { selected: true })).toContainText("To Learn");
  await page.getByRole("button", { name: "Open in trainer" }).click();
  await expect(page).toHaveURL(/\/trainer\?.*play=1/);
  await nav.getByRole("link", { name: "Practice" }).click();
  await expect(page).toHaveURL(/\/practice/);
  await expect(page.locator(".phrase-row--practice")).toHaveCount(1);
  await nav.getByRole("link", { name: "Library" }).click();
  await expect(page).toHaveURL(/\/library/);
  await nav.getByRole("link", { name: "Practice" }).click();
  await expect(page).toHaveURL(/\/practice/);
});

test("actions move a long phrase through all three lists and remove it", async ({ page }) => {
  await stubCatalog(page);
  await page.goto("/practice");
  await page.getByRole("link", { name: "Browse Library" }).waitFor();
  const search = page.getByRole("searchbox", { name: "Search or add a phrase" });
  const phrase = "I was just about to call you when " + "something unexpected happened ".repeat(5).trim();
  await search.fill(phrase);
  await page.getByRole("button", { name: "Add phrase" }).click();
  await expect(search).toHaveValue("");
  await expect(page.locator(".phrase-row__text")).toHaveText(phrase);
  const menu = page.getByRole("button", { name: "Options" });
  const sheet = page.getByRole("dialog");
  await menu.click();
  await expect(sheet.getByRole("heading")).toHaveText(phrase);
  expect(await sheet.evaluate(element => element.scrollWidth <= element.clientWidth)).toBe(true);
  await page.keyboard.press("Escape");
  await expect(menu).toBeFocused();
  for (const [action, tab] of [
    ["Move to Learning Now", "Learning Now"],
    ["Mark as Learned", "Learned"],
    ["Learn Again", "Learning Now"],
  ]) {
    await menu.click();
    await sheet.getByRole("button", { name: action }).click();
    await expect(page.locator(".phrase-row")).toHaveCount(0);
    await page.getByRole("tab", { name: new RegExp(tab) }).click();
    await expect(page.locator(".phrase-row__text")).toHaveText(phrase);
  }
  await menu.click();
  await sheet.getByRole("button", { name: "Remove from Practice" }).click();
  await page.reload();
  await expect(page.getByRole("link", { name: "Browse Library" })).toBeVisible();
});

test("search, source filters and sort work on saved and custom phrases", async ({ page }) => {
  await stubCatalog(page);
  await page.goto("/practice");
  await page.getByRole("link", { name: "Browse Library" }).waitFor();
  const search = page.getByRole("searchbox");
  for (const phrase of ["tell him", "a new phrase"]) {
    await search.fill(phrase);
    await search.press("Enter");
    await expect(search).toHaveValue("");
  }
  await expect(page.locator(".phrase-row__text")).toHaveText(["a new phrase", "tell him"]);
  await search.fill("tɛlɪm");
  await expect(page.locator(".phrase-row__text")).toHaveText("tell him");
  await search.clear();
  const filters = page.getByRole("button", { name: /Open filters/ });
  await filters.click();
  const sheet = page.getByRole("dialog", { name: "Filters" });
  await sheet.getByRole("checkbox", { name: /Your phrases/ }).click();
  await expect(sheet.getByLabel("Sort by")).toHaveCount(0);
  await sheet.getByRole("button", { name: "Show 1 phrase" }).click();
  await expect(page.locator(".phrase-row__text")).toHaveText("tell him");
  await page.getByRole("button", { name: "Remove source filter" }).click();
  await expect(page.locator(".phrase-row__text")).toHaveText(["a new phrase", "tell him"]);
  const sortToggle = page.getByRole("button", { name: "Added · newest first" });
  await sortToggle.click();
  await expect(page.getByRole("button", { name: "Added · oldest first" })).toHaveAttribute("aria-pressed", "true");
  await expect(page.locator(".phrase-row__text")).toHaveText(["tell him", "a new phrase"]);
  await page.getByRole("button", { name: "Added · oldest first" }).click();
  await expect(page.locator(".phrase-row__text")).toHaveText(["a new phrase", "tell him"]);
});

test("signed-in lists keep translations, long rows and keyboard navigation at narrow widths", async ({ page, isMobile }) => {
  const user = { id: "learner", email: "practice@example.com", name: "Learner" };
  const phrases = Array.from({ length: 60 }, (_, index) => ({
    id: `custom-${index}`, text: index === 0 ? "ab".repeat(120) : `Saved phrase ${index}`,
    sourceType: "custom", status: "learning_now", translation: `Translation ${index}`,
    pattern: "", ipa: "", context: "", analysis: null,
  }));
  await page.route("**/api/session", route => route.fulfill({ json: { user } }));
  await page.route("**/api/phrases", route => route.fulfill({ json: { user, phrases } }));
  await page.setViewportSize({ width: isMobile ? 320 : 761, height: 740 });
  await page.goto("/practice?signedIn=1");
  await expect(page).toHaveURL(/\/practice$/);
  await expect(page.getByText("Translation 0", { exact: true })).toBeVisible();
  expect(await page.locator("body").evaluate(b => b.scrollWidth <= b.clientWidth)).toBe(true);
  await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
  await expect(page.getByText("Saved phrase 59", { exact: true })).toBeInViewport();
  await page.getByRole("tab", { selected: true }).press("ArrowRight");
  await expect(page.getByRole("tab", { selected: true })).toContainText("Learned");
  await expect(page.getByRole("searchbox")).toBeInViewport();
});

test("trainer and browser Back restore the originating Practice tab for each visit", async ({ page }) => {
  const user = { id: "learner", email: "practice@example.com", name: "Learner" };
  const phrases = ["to_learn", "learning_now", "learnt"].map(status => ({
    id: status, text: status, status, sourceType: "custom", translation: "",
    pattern: "", ipa: "", context: "", analysis: null,
  }));
  await page.route("**/api/session", route => route.fulfill({ json: { user } }));
  await page.route("**/api/phrases", route => route.fulfill({ json: { user, phrases } }));
  await page.route("https://youglish.com/public/emb/widget.js", route => route.fulfill({
    contentType: "application/javascript", body: "",
  }));
  await page.goto("/practice");
  const word = page.locator(".phrase-row__text");
  await expect(word).toHaveText("learning_now");
  for (const [index, { status }] of phrases.entries()) {
    const tab = page.locator(`[data-practice-tab="${status}"]`);
    await tab.click();
    await expect(word).toHaveText(status);
    await page.getByRole("button", { name: "Open in trainer" }).click();
    await expect(page).toHaveURL(/\/trainer\?.*play=1/);
    if (index === 1) await page.goBack();
    else await page.locator("#backBtn").click();
    await expect(page).toHaveURL(/\/practice/);
    await expect(word).toHaveText(status);
    await expect(tab).toHaveAttribute("aria-selected", "true");
  }
  // A new selection after Back supersedes the tab used to open the player.
  await page.getByRole("tab", { name: /To Learn/ }).click();
  await page.reload();
  await expect(word).toHaveText("to_learn");
  await page.getByRole("tab", { name: /Learned/ }).click();
  await page.goto("/library");
  await page.goto("/practice");
  await expect(word).toHaveText("learnt");
  await page.reload();
  await expect(word).toHaveText("learnt");
});
