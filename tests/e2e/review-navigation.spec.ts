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

test("opening Review while the badge is loading keeps the newer board", async ({ page }) => {
  await stubAccount(page, { phrases: [{ id: "p-due", text: "run into", status: "learning_now" }] });
  const start = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  const loads: string[] = [];
  await page.route("**/api/practice-memory**", async route => {
    const format = route.request().headers()["x-practice-board"];
    loads.push(format);
    if (format === "count-v1") {
      start.resolve();
      await release.promise;
      return route.fulfill({ json: { format, evaluatedAt: "2026-12-01T10:00:00.000Z", dueCount: 0 } });
    }
    return route.fulfill({ json: makeReviewBoard({ problematic: [], upcoming: [] }) });
  });
  await page.goto("/practice?tab=learning_now");
  await start.promise;
  const tab = page.getByRole("tab", { name: /Review/ });
  try {
    await tab.click();
    await expect(tab).toContainText("1");
  } finally {
    release.resolve();
  }
  await page.locator(".repeat-due [data-phrase-id='p-due']").getByRole("button", { name: "Show translation" }).click();
  await expect(page.locator(".repeat-due .repeat-rating-btn")).toHaveCount(4);
  expect(loads).toEqual(["count-v1", "queue-v1"]);
});

test("Review still loads when the phrase list fails while the learner switches tabs", async ({ page }) => {
  await stubAccount(page);
  const started = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  await page.route("**/api/phrases", async route => {
    started.resolve();
    await release.promise;
    return route.fulfill({ status: 503, json: { error: "List unavailable" } });
  });
  const calls: string[] = [];
  await page.route("**/api/practice-memory**", route => {
    calls.push(route.request().headers()["x-practice-board"]);
    return route.fulfill({ json: makeReviewBoard({ problematic: [], upcoming: [] }) });
  });
  await page.goto("/practice?tab=learning_now");
  await started.promise;
  try {
    await page.getByRole("tab", { name: /Review/ }).click();
  } finally {
    release.resolve();
  }
  await expect(page.getByRole("alert")).toContainText("List unavailable");
  await expect(page.locator(".repeat-due [data-phrase-id='p-due']")).toBeVisible();
  expect(calls).toEqual(["queue-v1"]);
});
