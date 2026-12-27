import { expect, test } from "@playwright/test";
import { stubAccount } from "./helpers/account";
import { catalogFixture } from "./helpers/catalog";

test.beforeEach(async ({ page }) => {
  const spoken = {
    ...catalogFixture[0],
    id: "spoken",
    text: "gonna",
    analysis: {
      ...catalogFixture[0].analysis, kind: "lexicon", mechanisms: ["elision", "reduction"],
      pattern: "gonna", ipa: "ɡənə", searchQuery: "gonna",
    },
  };
  await stubAccount(page, { catalog: [...catalogFixture, spoken] });
  await page.goto("/library");
  await expect(page.locator(".phrase-row")).toHaveCount(catalogFixture.length);
});

test("Library keeps the five sections and shows each spoken form once", async ({ page, isMobile }) => {
  const nav = page.getByRole("navigation", { name: "Primary navigation" });
  await expect(nav.getByRole("link")).toHaveCount(5);
  await expect(nav.getByRole("link", { name: "Library" })).toHaveAttribute("aria-current", "page");
  const box = (await nav.boundingBox())!;
  if (isMobile) expect(box.y + box.height).toBeCloseTo(page.viewportSize()!.height, 0);
  else expect(box.y).toBeLessThan(80);

  await page.getByRole("button", { name: /spoken forms/i }).click();
  await expect(page.locator(".phrase-row")).toHaveCount(1);
  await expect(page.locator(".phrase-row__ipa")).toBeVisible();
  await page.getByRole("button", { name: "Add to Learn" }).click();
  await expect(page.locator(".phrase-row__added")).toBeVisible();
  await page.route("https://youglish.com/public/emb/widget.js", route => route.fulfill({
    contentType: "application/javascript", body: "",
  }));
  await page.getByRole("button", { name: "Open in trainer" }).click();
  await expect(page).toHaveURL(/\/trainer\?phrase=gonna&phraseId=spoken&play=1/);
  await nav.getByRole("link", { name: "Library" }).click();
  await expect(page).toHaveURL(/\/library/);
  await expect(page.locator(".phrase-row")).toHaveCount(catalogFixture.length);
  await page.getByRole("button", { name: /spoken forms/i }).click();
  await expect(page.locator(".phrase-row__added")).toBeVisible();
});

test("an unsaved phrase opened from Library can be added in the trainer", async ({ page }) => {
  await page.route("https://youglish.com/**", route => route.fulfill({ contentType: "application/javascript", body: "" }));
  await page.locator(".phrase-row").filter({ hasText: "a couple of" }).getByRole("button", { name: "Open in trainer" }).click();
  await expect(page.locator("h1")).toHaveText("a couple of");
  await expect(page.getByRole("button", { name: "Add phrase" })).toBeEnabled();
});

test("Library supports sound search, empty results, filters and sorting", async ({ page }) => {
  const search = page.getByRole("searchbox", { name: "Search the catalog" });
  await search.fill("tɛlɪm");
  await expect(page.locator(".phrase-row__text")).toHaveText("tell him");
  await search.fill("zzz-no-match");
  await expect(page.getByText("No matching phrases")).toBeVisible();
  await page.getByRole("button", { name: "Reset filters" }).click();
  await expect(search).toHaveValue("");
  await page.getByRole("button", { name: /Open filters/ }).click();
  const sheet = page.getByRole("dialog", { name: "Filters" });
  await sheet.locator(".filter-option__label", { hasText: "Elision" }).click();
  await sheet.getByLabel("Sort by").selectOption("alpha_asc");
  await sheet.getByRole("button", { name: "Show 3 phrases" }).click();
  await expect(page.locator(".phrase-row__text")).toHaveText(["a couple of", "probably", "tell him"]);
  await page.getByRole("button", { name: "Remove filter Elision" }).click();
  await expect(page.locator(".phrase-row")).toHaveCount(catalogFixture.length);
});
