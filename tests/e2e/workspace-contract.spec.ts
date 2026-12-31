import { expect, test, type Page } from "@playwright/test";
import { stubAccount } from "./helpers/account";
import { catalogFixture } from "./helpers/catalog";
import { defaultDueItem, makeReviewBoard } from "./helpers/review";

test("Practice limits mounted rows and searches beyond the virtual window", async ({ page }) => {
  const phrases = Array.from({ length: 201 }, (_, index) => ({
    id: String(index),
    text: "Phrase " + index,
    translation: index === 0 ? "последняя иголка" : "",
    status: "learning_now",
    updatedAt: new Date(Date.UTC(2020, 0, 1, 0, 0, index)).toISOString(),
  }));
  await stubAccount(page, { phrases });
  // Library's alphabetical sort must not override the default Practice order.
  await page.addInitScript(() => localStorage.setItem("unmumble-library-sort-v1", "alpha_asc"));
  await page.goto("/practice");
  const rows = page.locator(".phrase-row__text");
  await expect(rows.first()).toHaveText("Phrase 200");
  expect(await rows.count()).toBeLessThan(80);
  const last = page.getByText("Phrase 0", { exact: true });
  await expect(last).toHaveCount(0);
  const search = page.getByRole("searchbox");
  await search.fill("ПОСЛЕДНЯЯ ИГОЛКА");
  await expect(rows).toHaveText(["Phrase 0"]);
  await expect(search).toBeFocused();
  const viewport = page.viewportSize()!;
  await page.setViewportSize({ width: viewport.width, height: 410 });
  await page.emulateMedia({ colorScheme: "dark" });
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  await expect(search).toBeFocused();
  await expect(rows).toHaveText(["Phrase 0"]);
  await page.setViewportSize(viewport);
  await search.clear();
  await expect(rows.first()).toHaveText("Phrase 200");
  await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
  await expect(rows.last()).toHaveText("Phrase 0");
  expect(await rows.count()).toBeLessThan(80);
  await page.evaluate(() => window.scrollTo(0, 0));
  await expect(rows.first()).toHaveText("Phrase 200");
  await expect(last).toHaveCount(0);
});

test("reusing a catalog card preserves its pronunciation and removal needs no native dialog", async ({ page }) => {
  const [card] = catalogFixture;
  await stubAccount(page);
  await page.route("**/api/phrases", route => route.request().method() === "POST"
    ? route.fulfill({ json: { id: card.id, created: false, status: "to_learn" } })
    : route.fallback());
  const dialogs: string[] = [];
  page.on("dialog", async dialog => {
    dialogs.push(dialog.type());
    await dialog.dismiss();
  });
  await page.goto("/practice");
  await page.getByRole("link", { name: "Browse Library" }).waitFor();
  const search = page.getByRole("searchbox");
  await search.fill(card.text);
  await search.press("Enter");
  await expect(page.getByRole("tab", { selected: true })).toContainText("To Learn");
  await expect(page.locator(".phrase-row__ipa")).toHaveText(card.analysis.ipa);
  await page.getByRole("button", { name: "Options" }).click();
  await page.getByRole("button", { name: "Remove from Practice" }).click();
  await expect(page.locator(".phrase-row")).toHaveCount(0);
  expect(dialogs).toEqual([]);
});

// A buffered response can resolve even after the caller has tried to abort it.
async function withholdResponse(page: Page, path: string, value: unknown, occurrence = 1) {
  await page.addInitScript(({ path, value, occurrence }) => {
    const original = window.fetch;
    let seen = 0;
    window.fetch = async (input, init) => {
      if ((init?.method ?? "GET") === "GET" && new URL(String(input), location.href).pathname === path
          && ++seen === occurrence) {
        await new Promise(resolve => window.addEventListener("release-response", resolve, { once: true }));
        return Response.json(value);
      }
      return original(input, init);
    };
  }, { path, value, occurrence });
  return () => page.evaluate(async () => {
    window.dispatchEvent(new Event("release-response"));
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
  });
}

test("a late initial board cannot replace a newer Review tab response", async ({ page }) => {
  await stubAccount(page);
  const board = makeReviewBoard({ problematic: [], upcoming: [] });
  const old = makeReviewBoard({ dueToday: [{ ...defaultDueItem, text: "outdated" }], problematic: [], upcoming: [] });
  await page.route("**/api/practice-memory**", route => route.fulfill({ json: board }));
  const release = await withholdResponse(page, "/api/practice-memory", old);
  await page.goto("/practice");
  await page.getByRole("link", { name: "Browse Library" }).waitFor();
  await page.getByRole("tab", { name: /Review/ }).click();
  const due = page.locator(".repeat-row[data-phrase-id='p-due']");
  await expect(due).toContainText(defaultDueItem.text);
  await release();
  await expect(due).toContainText(defaultDueItem.text);
});

test("every list can save a new phrase into To Learn without reloading", async ({ page }) => {
  await stubAccount(page);
  await page.goto("/practice");
  for (const [tab, text] of [
    ["Learning Now", "a fresh phrase"],
    ["Learned", "the second phrase"],
    ["Review", "this one too"],
    ["To Learn", "the final phrase"],
  ]) {
    await page.getByRole("tab", { name: new RegExp(tab) }).click();
    const search = page.getByRole("searchbox");
    await search.fill(text);
    await search.press("Enter");
    await expect(page.getByRole("tab", { selected: true })).toContainText("To Learn");
    await expect(page.locator(".phrase-row__text").first()).toHaveText(text);
    await expect(search).toHaveValue("");
  }
});

for (const [change, user] of [["a switch", { id: "another" }], ["logout", null]] as const) {
  test(change + " during startup cannot expose another user's list or start Review", async ({ page }) => {
    await stubAccount(page);
    const reviewRequests: string[] = [];
    page.on("request", request => {
      if (request.url().includes("/api/practice-memory")) reviewRequests.push(request.url());
    });
    await page.route("**/api/phrases", route => route.fulfill({ json: {
      user,
      phrases: [{ id: "private", status: "learning_now", text: "private words", sourceType: "custom" }],
    } }));
    await page.goto("/practice");
    await expect(page.getByRole("alert")).toBeVisible();
    await expect(page.getByText("private words")).toHaveCount(0);
    await expect(page.getByRole("searchbox")).toHaveCount(0);
    expect(reviewRequests).toEqual([]);
  });
}

test("two failed deletions cannot restore an older account list after a newer refresh", async ({ page }) => {
  const phrases = ["one", "two"].map(text => ({ id: text, text, status: "learning_now" }));
  await stubAccount(page, { phrases });
  const reply = (text: string) => ({
    user: { id: "learner" },
    phrases: [{ id: "updated", text, status: "learning_now", sourceType: "custom" }],
  });
  const release = await withholdResponse(page, "/api/phrases", reply("stale revision"), 2);
  let deletes = 0;
  await page.route("**/api/phrases*", route => {
    if (route.request().method() === "DELETE") {
      deletes++;
      return route.fulfill({ status: 409, json: { error: "changed" } });
    }
    return deletes ? route.fulfill({ json: reply("latest revision") }) : route.fallback();
  });
  await page.goto("/practice");
  const rows = page.locator(".phrase-row__text");
  await expect(rows).toHaveCount(2);
  for (const remaining of [1, 0]) {
    await page.getByRole("button", { name: "Options" }).first().click();
    await page.getByRole("button", { name: "Remove from Practice" }).click();
    await expect(rows).toHaveCount(remaining);
  }
  await expect(rows).toHaveText(["latest revision"], { timeout: 10000 });
  expect(deletes).toBe(2);
  await release();
  await expect(rows).toHaveText(["latest revision"]);
});
