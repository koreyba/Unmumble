import { expect, test, type Page } from "@playwright/test";
import { predictFirstReviewItem } from "../../app/components/workspace/repeat-format";
import type { TodayProgress } from "../../lib/progress/today";
import { stubAccount } from "./helpers/account";
import { defaultNewItem, makeReviewBoard, reviewEvaluatedAt } from "./helpers/review";

test.use({ timezoneId: "UTC" });

const card = { ...defaultNewItem, sourceType: "custom", category: "learning" } as const;
const saved = "call it a day · Saved — next review tomorrow";

test.beforeEach(async ({ page, isMobile }) => {
  if (isMobile) await page.setViewportSize({ width: 320, height: 740 });
  await stubAccount(page, { phrases: [{ id: card.phraseId, text: card.text, status: "learning_now" }] });
  await page.route("**/api/settings/practice-tour", route => route.fulfill({ json: { accountId: "learner", status: "completed" } }));
  await page.route("**/api/progress/visit", route => route.fulfill({ json: { date: "2026-12-22" } }));
});

async function practice(page: Page, response: TodayProgress | Promise<TodayProgress> | null) {
  const empty = { dueToday: [], problematic: [], upcoming: [] };
  const fresh = makeReviewBoard({ ...empty, unpracticed: [card] });
  const item = predictFirstReviewItem(card, reviewEvaluatedAt);
  await page.route(/\/api\/practice-memory(?:\?.*)?$/, async route => {
    if (route.request().method() === "GET") return route.fulfill({ json: fresh });
    const progress = await response;
    if (!progress) return route.fulfill({ status: 500, json: { error: "Save failed" } });
    return route.fulfill({ json: {
      board: makeReviewBoard({ ...empty, upcoming: [item] }),
      result: { ok: true, eventId: "first", practice: item.practice },
      progress,
    } });
  });
  await page.route("**/api/practice-memory/history**", route => route.fulfill({ json: { board: fresh, deleted: true } }));
  await page.goto("/practice?tab=review");
  await page.getByRole("button", { name: "Add to review: call it a day" }).click();
}

test("the saved review shows its XP only after confirmation and clears it on undo", async ({ page }) => {
  const pending = Promise.withResolvers<TodayProgress>();
  const posted = page.waitForRequest(request => request.method() === "POST" && request.url().endsWith("/api/practice-memory"));
  await practice(page, pending.promise);
  await posted;
  const reward = page.locator(".practice-undo .repeat-reward");
  await expect(reward).toHaveCount(0);
  pending.resolve({ today: 3, goal: 5, credited: true });
  await expect(page.getByText(saved, { exact: true })).toBeVisible();
  await expect(reward).toContainText("+1 XP · 3/5");
  await expect(reward.locator("circle:last-child")).toHaveCSS("animation-name", "review-fill");
  await expect(reward).not.toContainText("Goal reached!");
  await page.getByRole("button", { name: "Undo" }).click();
  await expect(page.getByRole("button", { name: "Add to review: call it a day" })).toBeVisible();
  await expect(reward).toHaveCount(0);
});

test("the goal star fits inside the existing confirmation", async ({ page }) => {
  await practice(page, { today: 5, goal: 5, credited: true });
  const notice = page.locator(".practice-undo");
  await expect(notice.getByText("Goal reached!")).toBeVisible();
  await expect(notice).toContainText("+1 XP · 5/5");
  await expect(notice).toBeInViewport({ ratio: 1 });
  const undo = notice.getByRole("button", { name: "Undo" });
  // WebKit can round the intersection ratio down for a fully visible, fractional-pixel button.
  // Check its actual edges against the visible notice, then exercise the action.
  await expect(undo).toBeVisible();
  expect(await undo.evaluate(button => {
    const bounds = button.getBoundingClientRect();
    const panel = button.closest(".practice-undo")!.getBoundingClientRect();
    return bounds.left >= panel.left && bounds.right <= panel.right
      && bounds.top >= panel.top && bounds.bottom <= panel.bottom;
  })).toBe(true);
  await undo.click();
  await expect(page.getByRole("button", { name: "Add to review: call it a day" })).toBeVisible();
});

test("extra credit after the goal stays quiet with reduced motion", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await practice(page, { today: 6, goal: 5, credited: true });
  const reward = page.locator(".repeat-reward");
  await expect(reward).toContainText("+1 XP · 6/5");
  await expect(reward).not.toContainText("Goal reached!");
  await expect(reward.locator("circle:last-child")).toHaveCSS("animation-name", "none");
});

test("uncredited saves don't celebrate the same goal twice", async ({ page }) => {
  await practice(page, { today: 5, goal: 5, credited: false });
  await expect(page.getByText(saved, { exact: true })).toBeVisible();
  await expect(page.locator(".repeat-reward")).toHaveCount(0);
});

test("failed requests never advertise XP", async ({ page }) => {
  await practice(page, null);
  await expect(page.getByText("Save failed")).toBeVisible();
  await expect(page.locator(".repeat-reward")).toHaveCount(0);
});
