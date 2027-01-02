import { expect, test } from "@playwright/test";
import { stubAccount } from "./helpers/account";
import { defaultNewItem, makeReviewBoard } from "./helpers/review";

test("Review searches closed sections and hidden pages without losing the open group or page size", async ({ page }) => {
  const example = makeReviewBoard().upcoming[0];
  const board = makeReviewBoard({
    unpracticed: Array.from({ length: 22 }, (_, i) => ({
      ...defaultNewItem, phraseId: `new-${i}`, text: `Fresh ${i}`, context: i === 21 ? "Lilac" : "",
    })),
    upcoming: Array.from({ length: 1000 }, (_, i) => ({
      ...example, phraseId: `up-${i}`, text: `Future ${i}`, translation: i === 999 ? "lilac" : "",
    })),
  });
  await stubAccount(page, { phrases: [{ id: "p-due", text: "run into", status: "learning_now" }] });
  await page.route("**/api/practice-memory**", route => route.fulfill({ json: board }));
  await page.goto("/practice?tab=review");
  const upcoming = page.locator(".repeat-upcoming");
  const next = upcoming.locator("h2 button");
  const fresh = page.locator(".repeat-unpracticed .repeat-row");
  const search = page.getByRole("searchbox");
  await expect(next).toContainText("1001");
  await expect(upcoming.locator(".repeat-row")).toHaveCount(0);
  await expect(fresh).toHaveCount(10);
  await page.locator(".repeat-unpracticed__more").click();
  await expect(fresh).toHaveCount(20);

  await search.fill("LILAC");
  await expect(next).toContainText("1");
  await expect(fresh).toHaveCount(1);
  await expect(fresh).toContainText("Fresh 21");
  await next.click();
  await expect(upcoming.locator(".repeat-row")).toContainText("Future 999");
  await next.click();
  await search.fill("forgot preposition");
  await expect(page.getByText("Nothing to review yet")).toBeVisible();
  await search.fill("put off");
  await page.getByRole("button", { name: /^Struggling/ }).click();
  await expect(upcoming.locator(".repeat-row")).toContainText("put off");
  await page.getByRole("button", { name: "All", exact: true }).click();
  await search.clear();
  await expect(next).toHaveAttribute("aria-expanded", "false");
  await expect(fresh).toHaveCount(20);
});
