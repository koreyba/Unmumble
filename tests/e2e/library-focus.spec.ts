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

test("the same Library button adds, removes and offers three seconds to undo either action", async ({ page, isMobile }) => {
  const row = page.getByRole("article").filter({ hasText: "tell him" });
  const add = row.getByRole("button", { name: "Add to Learn" });
  const remove = row.getByRole("button", { name: "Remove from Practice" });
  const undo = page.getByRole("button", { name: "Undo" });
  const toast = page.locator(".practice-undo");
  const press = (button: typeof add) => isMobile ? button.tap() : button.click();
  await press(add);
  await expect(toast).toContainText("Added to");
  await expect(toast.locator(".ui-notice__body > span")).toHaveCSS("animation-duration", "3s");
  await expect(remove).toBeVisible();
  await expect(remove).not.toHaveAttribute("data-removing");
  await press(undo);
  await expect(add).toBeEnabled();
  await expect(toast).toBeHidden();

  await press(add);
  await expect(remove).toBeVisible();
  if (!isMobile) {
    await page.mouse.move(0, 0);
    await remove.hover();
    await expect(remove).toHaveAttribute("data-removing", "true");
  }
  await press(remove);
  await expect(toast).toContainText("Removed from Practice");
  await expect(add).toBeVisible();
  await press(undo);
  await expect(remove).toBeEnabled();
  await expect(toast).toBeHidden();
  await page.reload();
  await press(remove);
  await expect(undo).toBeVisible();
  await expect(undo).toBeHidden({ timeout: 5000 });
  await page.reload();
  await expect(add).toBeVisible();
});

test("Undo puts existing phrases back in their original queue and position", async ({ page }) => {
  const { phrases } = await stubAccount(page);
  const statuses = ["to_learn", "learning_now", "learnt"];
  const updated_at = "2026-01-03T17:14:32.000Z";
  statuses.forEach((status, i) => Object.assign(phrases[i], { status, updated_at, translation: "preserved" }));
  await page.reload();
  for (const [i, status] of statuses.entries()) {
    const row = page.getByRole("article").filter({ hasText: phrases[i].text });
    const remove = row.getByRole("button", { name: "Remove from Practice" });
    await remove.click();
    const dialog = page.getByRole("dialog");
    if (status !== "to_learn") {
      await expect(dialog).toContainText(phrases[i].text);
      await expect(dialog).toContainText(status === "learning_now" ? "Learning Now" : "Learned");
      await dialog.getByRole("button", { name: "Cancel" }).click();
      await expect(dialog).toBeHidden();
      expect(phrases[i].status).toBe(status);
      await remove.click();
      await dialog.getByRole("button", { name: "Remove" }).click();
    }
    await expect(dialog).toBeHidden();
    await expect(row.getByRole("button", { name: "Add to Learn" })).toBeVisible();
    expect(phrases[i].status).toBe("pick");
    await page.getByRole("button", { name: "Undo" }).click();
    await expect(remove).toBeEnabled();
    expect(phrases[i]).toMatchObject({ status, updated_at, translation: "preserved" });
  }
});

test("a slow save cannot take Undo away from the latest tap", async ({ page }) => {
  const first = page.getByRole("article").filter({ hasText: "tell him" });
  const second = page.getByRole("article").filter({ hasText: "a couple of" });
  let release!: () => void;
  const held = new Promise<void>(resolve => { release = resolve; });
  await page.route("**/api/phrases", async route => {
    if (route.request().method() === "PATCH" && route.request().postDataJSON().id === catalogFixture[0].id) await held;
    await route.fallback();
  });
  const add = { name: "Add to Learn" };
  const remove = { name: "Remove from Practice" };
  await first.getByRole("button", add).click();
  await expect(first.getByRole("button", add)).toBeDisabled();
  await second.getByRole("button", add).click();
  await expect(second.getByRole("button", remove)).toBeVisible();
  release();
  await expect(first.getByRole("button", remove)).toBeVisible();
  await page.getByRole("button", { name: "Undo" }).click();
  await expect(second.getByRole("button", add)).toBeEnabled();
  await expect(first.getByRole("button", remove)).toBeEnabled();
});

for (const action of ["Remove from Practice", "Undo"]) {
  test(`a conflict on ${action} reloads the new status and clears stale actions`, async ({ page }) => {
    const { phrases } = await stubAccount(page);
    await page.reload();
    const row = page.getByRole("article").first();
    await row.getByRole("button", { name: "Add to Learn" }).click();
    const remove = row.getByRole("button", { name: "Remove from Practice" });
    await expect(remove).toBeVisible();
    phrases[0].status = "learning_now";
    await page.route("**/api/phrases?id=*", route => route.fulfill({ status: 409, json: { error: "phrase.editConflict" } }));
    await page.getByRole("button", { name: action }).click();
    await expect(page.getByRole("alert")).toBeVisible();
    await expect(remove).toHaveAttribute("aria-haspopup", "dialog");
    await expect(page.getByRole("button", { name: "Undo" })).toBeHidden({ timeout: 1000 });
  });
}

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
