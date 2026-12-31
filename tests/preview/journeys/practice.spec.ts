import { expect, type Page } from "@playwright/test";
import { test, timeZone, write } from "./fixture";
import { recordPracticeReviews } from "../../../lib/vocabulary/log-reviews";
import { boardFromSnapshot } from "../../../lib/vocabulary/review-snapshot";
import { loseReply } from "./lost-reply";

const phrase = "lean on each other";

async function progress(page: Page) {
  const result = await page.request.get("/api/progress", { params: { timeZone, milestones: "2" } });
  expect(result.ok()).toBe(true);
  return (await result.json()).personal;
}

async function openReview(page: Page) {
  await page.goto("/practice");
  await page.getByRole("searchbox").fill(phrase);
  const added = await write(page, "POST", "/api/phrases", () =>
    page.getByRole("button", { name: "Add phrase", exact: true }).click());
  expect(added).toMatchObject({ created: true, sourceType: "custom", status: "to_learn" });
  await page.locator(".phrase-row", { hasText: phrase }).getByRole("button", { name: "Options" }).click();
  const moved = await write(page, "PATCH", "/api/phrases", () =>
    page.getByRole("button", { name: "Move to Learning Now" }).click());
  expect(moved.status).toBe("learning_now");
  await page.getByRole("tab", { name: /^Review/ }).click();

  const add = page.getByRole("button", { name: `Add to review: ${phrase}` });
  return { add, added };
}

test("Practice → Review credits one day, Undo survives reload and allows a new review", async ({ page }) => {
  const { add, added } = await openReview(page);
  const rate = () => write(page, "POST", "/api/practice-memory", () => add.click());
  const { result, board, progress: credit } = await rate();
  expect(credit).toMatchObject({ today: 1, credited: true });
  expect(result).toMatchObject({
    ok: true, phraseId: added.id, debounced: false,
    practice: { lastRating: "good", practiceCount: 1 },
  });
  expect(board.format).toBe("queue-v1");
  expect(boardFromSnapshot(board).upcoming).toMatchObject([{ phraseId: added.id }]);
  await expect(add).toHaveCount(0);

  // Read the real Progress endpoint before the three-second Undo toast expires.
  const earned = await progress(page);
  expect(earned).toMatchObject({ practice: 1, practicedToday: true, streak: 1, tomorrow: 1 });
  const day = new Intl.DateTimeFormat("en-CA", { timeZone }).format(new Date(result.practice.lastPracticedAt));
  expect(earned.week.at(-1)).toEqual({ date: day, points: 1 });
  const undone = await write(page, "DELETE", "/api/practice-memory/history", () =>
    page.getByRole("button", { name: "Undo" }).click());
  expect(undone).toMatchObject({ deleted: true, phraseId: added.id, eventId: result.eventId, practice: null });

  await page.reload();
  await expect(add).toBeVisible();
  expect(await progress(page)).toMatchObject({ practice: 0, practicedToday: false, streak: 0, tomorrow: 0 });
  const again = await rate();
  expect(again.result).toMatchObject({ phraseId: added.id, debounced: false, practice: { practiceCount: 1 } });
  expect(again.result.eventId).not.toBe(result.eventId);
  await page.locator(".repeat-board").getByRole("link", { name: "Progress" }).click();
  await expect(page.locator(".progress-streak strong")).toHaveText("1");
  await expect(page.locator(".progress-goal")).toContainText(/1\s*\/\s*5/);
});

test("Review recovers from a lost POST over the real local Worker and credits a single practice", async ({ app, page }) => {
  const { add, added } = await openReview(page);
  await expect(add).toBeVisible();
  const { dropped } = await loseReply(page, "**/api/practice-memory");
  const calls: string[] = [];
  page.on("request", r => {
    if (new URL(r.url()).pathname === "/api/practice-memory") calls.push(r.method());
  });
  await add.click();
  expect(await dropped).toBe(200);
  await expect(page.getByText(/Could not confirm/)).toBeVisible();
  await expect(page.getByText(/\+1 XP/)).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Undo" })).toHaveCount(0);
  await expect(add).toHaveCount(0);
  expect(calls).toEqual(["POST", "GET"]);
  const saved = await app.db.prepare("SELECT id, rating FROM phrase_practice_events WHERE phrase_id = ?").bind(added.id).all();
  expect(saved.results).toMatchObject([{ rating: "good" }]);
  expect(await progress(page)).toMatchObject({ practice: 1, practicedToday: true, streak: 1, tomorrow: 1 });
});

async function seedDueCard(db: D1Database) {
  const prior = new Date(Date.now() - 2 * 86_400_000);
  await db.prepare(`INSERT INTO phrase_progress (user_id, phrase_id, status, created_at, updated_at)
    VALUES ('learner-alice', 'a01', 'learning_now', ?1, ?1)`).bind(prior.toISOString()).run();
  const first = await recordPracticeReviews(db, "learner-alice", [{ phraseId: "a01", rating: "good" }], prior);
  expect(first.recorded).toBe(1);
}

test("Review shows all four intervals on reveal without a second trip to the Worker", async ({ app, page }) => {
  await seedDueCard(app.db);
  const requests: string[] = [];
  page.on("request", r => {
    if (new URL(r.url()).pathname === "/api/practice-memory") requests.push(r.method());
  });
  const load = page.waitForResponse(r => new URL(r.url()).pathname === "/api/practice-memory");
  await page.goto("/practice?tab=review");
  expect(await (await load).json()).toMatchObject({ format: "queue-v1" });
  const row = page.locator(".repeat-row[data-phrase-id='a01']");
  await row.getByRole("button", { name: "Show translation" }).click();
  await expect(row.locator(".repeat-rating-btn__days")).toHaveText(["1 d", "2 d", "3 d", "8 d"]);
  expect(requests).toEqual(["GET"]);
  const { result } = await write(page, "POST", "/api/practice-memory", () =>
    row.getByRole("button", { name: /Good/ }).click());
  expect(result.practice).toMatchObject({ practiceCount: 2, lastRating: "good" });
  expect(requests).toEqual(["GET", "POST"]);
});

test("Learning Now loads just the due count and entering Review fetches the queue once", async ({ app, page }) => {
  await seedDueCard(app.db);
  const modules: string[] = [];
  const loads: string[] = [];
  page.on("request", r => {
    const path = new URL(r.url()).pathname;
    if (/\/review-(?:board|snapshot)-.*\.js$/.test(path)) modules.push(path);
    if (path === "/api/practice-memory") loads.push(r.headers()["x-practice-board"]);
  });
  await page.goto("/practice?tab=learning_now");
  const tab = page.getByRole("tab", { name: /^Review\s*1/ });
  await expect(tab).toBeVisible();
  expect(modules).toEqual([]);
  expect(loads).toEqual(["count-v1"]);
  await tab.click();
  await expect(page.locator(".repeat-row[data-phrase-id='a01']")).toBeVisible();
  expect(loads).toEqual(["count-v1", "queue-v1"]);
});
