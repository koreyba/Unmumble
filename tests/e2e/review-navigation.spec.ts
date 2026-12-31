import { expect, test } from "@playwright/test";
import { stubAccount } from "./helpers/account";
import { defaultDueItem, makeReviewBoard } from "./helpers/review";

for (const method of ["POST", "DELETE", "PATCH"]) {
  test("leaving Review lets a slow " + method + " finish once and refreshes the reopened board", async ({ page }) => {
    const due = makeReviewBoard({ problematic: [], upcoming: [] });
    const rated = makeReviewBoard({ dueToday: [], problematic: [], upcoming: [defaultDueItem] });
    let board = due;
    let writes = 0;
    let cancelled = false;
    const release = Promise.withResolvers<void>();
    await stubAccount(page, { phrases: [{ id: "p-due", text: "run into", status: "learning_now" }] });
    await page.route("**/api/practice-memory**", async route => {
      const req = route.request();
      if (req.method() === "GET") return route.fulfill({ json: board });
      if (req.method() === method) {
        writes++;
        await release.promise;
      }
      board = req.method() === "POST" ? rated : due;
      const snapshot = { rating: "good", errorContext: "" };
      return route.fulfill({ json: { board, result: {
        eventId: "e-1", debounced: method === "PATCH", previousEvent: snapshot, nextEvent: snapshot,
      } } });
    });
    page.on("requestfailed", req => {
      if (req.method() === method && req.url().includes("/api/practice-memory")) cancelled = true;
    });
    await page.goto("/practice?tab=review");
    const row = page.locator(".repeat-due [data-phrase-id='p-due']");
    await row.getByRole("button", { name: "Show translation" }).click();
    await row.getByRole("button", { name: /Good/ }).click();
    if (method !== "POST") await page.getByRole("button", { name: "Undo" }).click();
    await expect.poll(() => writes).toBe(1);
    try {
      await page.getByRole("tab", { name: /Learning Now/ }).click();
      await expect(page.locator(".phrase-row__text")).toHaveText("run into");
      await page.getByRole("tab", { name: /Review/ }).click();
      await expect(page.getByRole("tab", { name: /Review/ })).toHaveAttribute("aria-selected", "true");
      expect(cancelled).toBe(false);
      if (method === "POST") {
        await row.getByRole("button", { name: "Show translation" }).click();
        await expect(row.getByRole("button", { name: /Good/ })).toBeDisabled();
      }
    } finally {
      release.resolve();
    }
    if (method === "POST") await expect(page.locator(".repeat-due")).toContainText("All caught up");
    else await expect(row).toBeVisible();
    await expect(page.getByRole("button", { name: "Undo" })).toHaveCount(0);
    expect(cancelled).toBe(false);
    expect(writes).toBe(1);
  });
}
