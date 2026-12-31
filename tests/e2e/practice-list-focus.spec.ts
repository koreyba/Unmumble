import { expect, test } from "@playwright/test";
import { stubAccount, stubPracticeSession } from "./helpers/account";
import { catalogFixture, stubCatalog } from "./helpers/catalog";
import { defaultDueItem, makeReviewBoard } from "./helpers/review";

test("empty account hides every tab count until the first word is saved", async ({ page }) => {
  const user = { id: "learner", email: "practice@example.com", name: "Learner" };
  await page.route("**/api/session", route => route.fulfill({ json: { user } }));
  await page.route("**/api/phrases", route => route.fulfill({
    json: route.request().method() === "GET" ? { user, phrases: [] } : { id: "first", status: "to_learn" },
  }));
  await page.route("**/api/practice-memory**", route => route.fulfill({
    json: makeReviewBoard({ dueToday: [], problematic: [], upcoming: [] }),
  }));
  await page.goto("/practice");
  await page.getByRole("tab", { name: /Review/ }).click();
  await expect(page.getByText("Nothing to review yet")).toBeVisible();
  const counts = page.getByRole("tablist").locator(".library-format-count");
  await expect(counts).toHaveCount(0);

  await page.getByRole("tab", { name: "Learning Now" }).click();
  const input = page.getByRole("searchbox");
  await input.fill("hello");
  await expect(page.getByText(/No matches|Nothing found/i)).toHaveCount(0);
  await page.getByRole("button", { name: "Add phrase", exact: true }).click();
  await expect(page.getByRole("tab", { selected: true })).toContainText("To Learn");
  await expect(page.locator(".phrase-row__text")).toHaveText("hello");
  await expect(counts).toHaveText(["1", "0", "0", "0"]);
});

test("empty Practice offers the Library and only shows phrases after saving", async ({ page, isMobile }) => {
  const stack = { ...catalogFixture[1], analysis: { ...catalogFixture[1].analysis, kind: "stack" } };
  await stubAccount(page, { catalog: [catalogFixture[0], stack] });
  await page.route("https://youglish.com/public/emb/widget.js", route => route.fulfill({
    contentType: "application/javascript", body: "",
  }));
  await page.goto("/practice");
  await expect(page.getByRole("tab", { selected: true })).toContainText("Learning Now");
  const browse = page.getByRole("link", { name: "Browse Library" });
  for (const name of ["Learning Now", "Learned", "To Learn"]) {
    await page.getByRole("tab", { name, exact: true }).click();
    await expect(page.getByText("What would you like to learn?")).toBeVisible();
    await expect(browse).toHaveAttribute("href", "/library");
    await expect(page.getByRole("article")).toHaveCount(0);
    await expect(page.getByRole("tablist").locator(".library-format-count")).toHaveCount(0);
    await expect(page.getByRole("button", { name: /Open filters/ })).toHaveCount(0);
  }
  const nav = page.getByRole("navigation", { name: "Primary navigation" });
  await expect(nav.getByRole("link", { name: "Practice" })).toHaveAttribute("aria-current", "page");
  const box = (await nav.boundingBox())!;
  if (isMobile) expect(box.y + box.height).toBeCloseTo(page.viewportSize()!.height, 0);
  else expect(box.y).toBeLessThan(80);

  await browse.click();
  await expect(page).toHaveURL(/\/library$/);
  await page.getByRole("article").filter({ hasText: "tell him" }).getByRole("button", { name: "Add to Learn" }).click();
  await expect(page.locator(".phrase-row__added")).toHaveCount(1);
  await nav.getByRole("link", { name: "Practice" }).click();
  await expect(page.locator(".phrase-row__text")).toHaveText("tell him");
  await expect(page.getByRole("tab", { selected: true })).toContainText("To Learn");
  await page.getByRole("button", { name: "Open in trainer" }).click();
  await expect(page).toHaveURL(/\/trainer\?.*play=1/);
  await expect(page.getByRole("button", { name: "Phrase saved" })).toBeDisabled();
  await expect(page).toHaveURL(/phraseId=fixture-atom-1/);
  await nav.getByRole("link", { name: "Practice" }).click();
  await expect(page).toHaveURL(/\/practice/);
  await expect(page.locator(".phrase-row--practice")).toHaveCount(1);
});

for (const signedIn of [false, true]) {
  const who = signedIn ? "account" : "guest";
  test(`an old Practice link hides Add and respects ${who} search access`, async ({ page, isMobile }) => {
    if (signedIn) await stubAccount(page);
    else await stubCatalog(page);
    await page.route("https://youglish.com/**", route => route.fulfill({ contentType: "application/javascript", body: "" }));
    await page.goto("/practice");
    await page.locator(signedIn ? ".practice-start" : ".guest-preview__login").waitFor();
    await page.goto("/trainer?phrase=a+couple+of&phraseId=fixture-atom-2&play=1&from=practice");
    await expect(page.locator("h1")).toHaveText("a couple of");
    const login = page.locator("#loginLink");
    if (signedIn) {
      // The login link also starts hidden while Trainer loads the account.
      await expect(page.locator("#viewerQuery")).toBeEditable();
      await expect(login).toHaveAttribute("hidden", "");
    } else {
      await expect(login).toHaveAttribute("href", /\/sign-in\?returnTo=.*a%2Bcouple%2Bof/);
      await expect(login).not.toHaveAttribute("hidden", "");
    }
    await expect(page.locator("#addViewerPhraseBtn")).toBeHidden();
    const search = page.getByRole("searchbox");
    if (isMobile) await page.getByRole("button", { name: "Search", exact: true }).tap();
    else await search.click();
    if (signedIn) {
      await search.fill("something else");
      await search.press("Enter");
      await expect(page.getByRole("button", { name: "Add phrase" })).toBeEnabled();
    } else {
      const dialog = page.getByRole("dialog", { name: "Sign in to continue" });
      await dialog.getByRole("button", { name: "Close" }).click();
      await expect(page.locator("h1")).toHaveText("a couple of");
      await expect(page.locator("#addViewerPhraseBtn")).toBeHidden();
    }
    await page.locator("#backBtn").click();
    await expect(page.locator(signedIn ? ".practice-start" : ".guest-preview__login")).toBeVisible();
  });
}

test("actions move a long phrase through all three lists and remove it", async ({ page }) => {
  await stubAccount(page);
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
  const removed = page.waitForResponse(response => response.request().method() === "DELETE" && response.url().includes("/api/phrases"));
  await sheet.getByRole("button", { name: "Remove from Practice" }).click();
  await removed;
  await page.reload();
  await expect(page.getByRole("link", { name: "Browse Library" })).toBeVisible();
});

test("search, source filters and sort work on saved and custom phrases", async ({ page }) => {
  await stubAccount(page);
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

test("all four Practice counts fit below their labels on phones", async ({ page }) => {
  const user = { id: "learner", email: "practice@example.com", name: "Learner" };
  const phrases = ["to_learn", "learning_now", "learnt"].flatMap((status, index) =>
    Array.from({ length: 123 + index }, (_, i) => ({
      id: `${status}-${i}`, text: `Phrase ${status} ${i}`, status, sourceType: "custom",
      translation: "", pattern: "", ipa: "", context: "", analysis: null,
    })));
  const dueToday = Array.from({ length: 106 }, (_, i) => ({ ...defaultDueItem, phraseId: `learning_now-${i}` }));
  await page.route("**/api/session", route => route.fulfill({ json: { user } }));
  await page.route("**/api/phrases", route => route.fulfill({ json: { user, phrases } }));
  await page.route("**/api/practice-memory**", route => route.fulfill({ json: makeReviewBoard({ dueToday }) }));
  await page.goto("/practice");
  const strip = page.getByRole("tablist");
  const counts = strip.locator(".library-format-count");
  await expect(counts).toHaveText(["123", "124", "125", "106"]);
  for (const width of [320, 390]) {
    await page.setViewportSize({ width, height: 740 });
    expect(await strip.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
    for (const count of await counts.all()) {
      await expect(count).toBeInViewport({ ratio: 1 });
      expect(await count.evaluate(el => {
        const label = document.createRange();
        label.selectNodeContents(el.parentElement!.firstChild!);
        return label.getBoundingClientRect().bottom <= el.getBoundingClientRect().top;
      })).toBe(true);
    }
  }
});

test("signed-in lists keep translations, long rows and keyboard navigation at narrow widths", async ({ page, isMobile }) => {
  const user = { id: "learner", email: "practice@example.com", name: "Learner" };
  const phrases = Array.from({ length: 60 }, (_, index) => ({
    id: `custom-${index}`, text: index === 0 ? "ab".repeat(120) : `Saved phrase ${index}`,
    sourceType: "custom", status: "learning_now", translation: `Translation ${index}`,
    pattern: "", ipa: "", context: "", analysis: null,
  }));
  await stubPracticeSession(page, user);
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
  await stubPracticeSession(page, user);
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

test("Practice shows the saved sentence with its translation and expands only clipped context", async ({ page, isMobile }) => {
  const user = { id: "learner", email: "practice@example.com", name: "Learner" };
  const long = "After the meeting, we took the long way home through the old town because we still had so much to catch up on before the train arrived.";
  const phrases = [
    { text: "go", translation: "идти", context: "Go now." },
    { text: "catch up", translation: "наверстать", context: long },
    { text: "right", translation: "правильно", context: "" },
    { text: "bail", translation: "", context: "Let's bail." },
    { text: "okay", translation: "ладно", context: "Okay" },
    { text: "deal", translation: "сделка", context: "сделка" },
  ].map((entry, index) => ({
    ...entry, id: `custom-${index}`, status: "learning_now", sourceType: "custom",
    pattern: "", ipa: "", analysis: null,
  }));
  await stubPracticeSession(page, user);
  await page.route("**/api/phrases", route => route.fulfill({ json: { user, phrases } }));
  if (isMobile) await page.setViewportSize({ width: 320, height: 720 });
  await page.goto("/practice");
  const rows = page.locator(".phrase-row--practice");
  await expect(rows.first().getByText("идти")).toBeVisible();
  await expect(rows.first().locator("mark")).toHaveText("Go");
  await expect(rows.first().getByText("Go now.")).toBeVisible();
  await expect(rows.first().locator("[aria-expanded]")).toHaveCount(0);
  await expect(rows.nth(2).locator(".phrase-row__context")).toHaveCount(0);
  await expect(rows.nth(3).getByText("Let's bail.")).toHaveCount(1);
  await expect(rows.nth(4).locator(".phrase-row__context")).toHaveCount(0);
  await expect(rows.nth(5).getByText("сделка")).toBeVisible();

  const sentence = rows.nth(1).getByRole("button", { name: long });
  await expect(sentence).toHaveAttribute("aria-expanded", "false");
  await expect(sentence.locator("mark")).toBeInViewport();
  const collapsed = (await sentence.boundingBox())!.height;
  if (isMobile) await sentence.tap();
  else await sentence.press("Enter");
  await expect(sentence).toHaveAttribute("aria-expanded", "true");
  expect((await sentence.boundingBox())!.height).toBeGreaterThan(collapsed);
  await expect(page.getByRole("dialog")).toHaveCount(0);
  expect(await page.locator("body").evaluate(b => b.scrollWidth <= b.clientWidth)).toBe(true);
  await sentence.click();
  await expect(sentence).toHaveAttribute("aria-expanded", "false");
});
