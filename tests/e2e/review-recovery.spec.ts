import { expect, test, type Page, type Route } from "@playwright/test";
import { stubAccount } from "./helpers/account";
import { defaultDueItem, makeReviewBoard } from "./helpers/review";

const due = makeReviewBoard({ problematic: [], upcoming: [] });
const rated = makeReviewBoard({ dueToday: [], problematic: [], upcoming: [defaultDueItem] });
const url = /^https?:\/\/[^/]+\/api\/practice-memory(?:\?.*)?$/;

function acknowledge(route: Route, payload: object) {
  const requestId = route.request().headers()["x-practice-request"];
  return route.fulfill({ json: { ...payload, refreshBoard: true, receipt: { requestId } } });
}

async function start(page: Page, handler: (route: Route) => Promise<void>) {
  await stubAccount(page, { phrases: [{ id: "p-due", text: "run into", status: "learning_now" }] });
  await page.route(url, handler);
  await page.goto("/practice?tab=review");
  const row = page.locator(".repeat-row[data-phrase-id='p-due']");
  await expect(row).toBeVisible();
  return row;
}

test("a confirmed review with no board retries only GET and keeps XP and Undo", async ({ page }) => {
  const writes: string[] = [];
  let reads = 0;
  let board = due;
  const row = await start(page, async route => {
    const req = route.request();
    if (req.method() === "GET") {
      if (writes.length && ++reads === 1) return route.fulfill({ status: 503, json: {} });
      return route.fulfill({ json: board });
    }
    writes.push(req.headers()["x-practice-request"]);
    board = rated;
    await acknowledge(route, {
      result: { ok: true, eventId: "e-1", debounced: false, practice: defaultDueItem.practice },
      progress: { today: 1, goal: 5, credited: true },
    });
  });
  await page.route("**/api/practice-memory/history", async route => {
    expect(route.request().method()).toBe("DELETE");
    expect(route.request().postDataJSON()).toMatchObject({ eventId: "e-1", phraseId: "p-due" });
    writes.push(route.request().headers()["x-practice-request"]);
    board = due;
    await acknowledge(route, { deleted: true });
  });
  await row.getByRole("button", { name: "Show translation" }).click();
  await row.getByRole("button", { name: /Good/ }).click();
  await expect(page.getByText(/Change saved/)).toBeVisible();
  await expect(page.getByText(/Could not save your rating/)).toHaveCount(0);
  await page.getByRole("button", { name: "Try again" }).click();
  await expect(page.getByText("+1 XP · 1/5")).toBeVisible();
  await page.getByRole("button", { name: "Undo" }).click();
  await expect(row).toBeVisible();
  expect(reads).toBe(3);
  expect(new Set(writes).size).toBe(2);
  expect(writes).toEqual([expect.any(String), expect.any(String)]);
});

test("a dropped POST response reloads the board without repeating a grade or guessing XP", async ({ page }) => {
  const requests: string[] = [];
  let saved = false;
  const row = await start(page, async route => {
    const req = route.request();
    if (saved || req.method() === "POST") requests.push(req.method() + ":" + req.headers()["x-practice-account"]);
    if (req.method() === "GET") return route.fulfill({ json: saved ? rated : due });
    saved = true;
    await route.abort("connectionreset");
  });
  await row.getByRole("button", { name: "Show translation" }).click();
  await row.getByRole("button", { name: /Good/ }).click();
  await expect(page.getByText(/Could not confirm/)).toBeVisible();
  await expect(page.locator(".repeat-due")).toContainText("All caught up");
  await expect(page.getByRole("button", { name: "Undo" })).toHaveCount(0);
  await expect(page.getByText(/\+1 XP/)).toHaveCount(0);
  expect(requests).toEqual(["POST:learner", "GET:learner"]);
});

test("switching tabs aborts a pending recovery and does not replace the reopened board", async ({ page }) => {
  let recover = false;
  let delayed: Route | undefined;
  const row = await start(page, async route => {
    if (route.request().method() === "POST") {
      recover = true;
      return acknowledge(route, { result: { ok: true, eventId: "e-1" } });
    }
    if (!recover || delayed) return route.fulfill({ json: due });
    delayed = route;
  });
  await row.getByRole("button", { name: "Show translation" }).click();
  await row.getByRole("button", { name: /Good/ }).click();
  await expect.poll(() => Boolean(delayed)).toBe(true);
  const failed = page.waitForEvent("requestfailed", req => req === delayed?.request());
  await page.getByRole("tab", { name: /Learning Now/ }).click();
  await failed;
  await page.getByRole("tab", { name: /Review/ }).click();
  await expect(row).toBeVisible();
  await expect(page.getByRole("button", { name: "Undo" })).toHaveCount(0);
});

test("a full board needs no GET; PATCH Undo and lost history deletion each recover with one read", async ({ page }) => {
  const calls: string[] = [];
  const previous = { rating: "again", errorContext: "mixed up" };
  const expected = { rating: "good", errorContext: "" };
  let board = due;
  const row = await start(page, async route => {
    const req = route.request();
    if (calls.length || req.method() === "POST") calls.push(req.method());
    if (req.method() === "GET") return route.fulfill({ json: board });
    board = rated;
    return route.fulfill({ json: {
      board, receipt: { requestId: req.headers()["x-practice-request"] },
      result: { debounced: true, eventId: "e-1", previousEvent: previous, nextEvent: expected },
    } });
  });
  await page.route("**/api/practice-memory/history**", async route => {
    const req = route.request();
    calls.push("history " + req.method());
    if (req.method() === "PATCH") {
      expect(req.postDataJSON()).toMatchObject({ eventId: "e-1", ...previous, expected });
      board = due;
      return acknowledge(route, { restored: true, eventId: "e-1" });
    }
    if (req.method() === "GET") {
      return route.fulfill({ json: {
        entries: [{ eventId: "e-1", ...previous, practicedAt: defaultDueItem.practice.lastPracticedAt }],
      } });
    }
    board = makeReviewBoard({ dueToday: [], problematic: [], upcoming: [] });
    return route.abort("connectionreset");
  });
  await row.getByRole("button", { name: "Show translation" }).click();
  await row.getByRole("button", { name: /Good/ }).click();
  await page.getByRole("button", { name: "Undo" }).click();
  await expect(row).toBeVisible();
  expect(calls).toEqual(["POST", "history PATCH", "GET"]);
  await row.getByRole("button", { name: "History" }).click();
  await page.getByRole("button", { name: "Delete entry" }).click();
  await expect(page.getByText(/Could not confirm/)).toBeVisible();
  await expect(page.getByRole("dialog", { name: "Practice history" })).toHaveCount(0);
  await expect(row).toHaveCount(0);
  expect(calls).toEqual(["POST", "history PATCH", "GET", "history GET", "history DELETE", "GET"]);
});

test("account change during recovery clears the old board and suppresses rewards and Undo", async ({ page }) => {
  const calls: string[] = [];
  const row = await start(page, async route => {
    const req = route.request();
    if (!calls.length && req.method() === "GET") return route.fulfill({ json: due });
    calls.push(req.method() + ":" + req.headers()["x-practice-account"]);
    if (req.method() === "GET") {
      return route.fulfill({ status: 409, json: { code: "review_account_changed" } });
    }
    await acknowledge(route, {
      result: { ok: true, eventId: "e-1" },
      progress: { today: 1, goal: 5, credited: true },
    });
  });
  await row.getByRole("button", { name: "Show translation" }).click();
  await row.getByRole("button", { name: /Good/ }).click();
  await expect(page.getByText(/Your account changed/)).toBeVisible();
  await expect(row).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Undo" })).toHaveCount(0);
  await expect(page.getByText(/\+1 XP/)).toHaveCount(0);
  expect(calls).toEqual(["POST:learner", "GET:learner"]);
});

test("a rejected review exposes the error without an extra board read", async ({ page }) => {
  const calls: string[] = [];
  const row = await start(page, async route => {
    const method = route.request().method();
    if (calls.length || method === "POST") calls.push(method);
    if (method === "GET") return route.fulfill({ json: due });
    return route.fulfill({ status: 400, json: { error: "Rating rejected" } });
  });
  await row.getByRole("button", { name: "Show translation" }).click();
  await row.getByRole("button", { name: /Good/ }).click();
  await expect(page.getByText("Rating rejected")).toBeVisible();
  await expect(row).toBeVisible();
  expect(calls).toEqual(["POST"]);
});

test("a reply for another request cannot provide a board, Undo target or XP", async ({ page }) => {
  const calls: string[] = [];
  const row = await start(page, async route => {
    const method = route.request().method();
    if (calls.length || method === "POST") calls.push(method);
    if (method === "GET") return route.fulfill({ json: due });
    return route.fulfill({ json: {
      receipt: { requestId: "other" }, board: rated,
      result: { ok: true, eventId: "other" }, progress: { today: 1, goal: 5, credited: true },
    } });
  });
  await row.getByRole("button", { name: "Show translation" }).click();
  await row.getByRole("button", { name: /Good/ }).click();
  await expect(page.getByText(/Could not confirm/)).toBeVisible();
  await expect(row).toBeVisible();
  await expect(page.getByRole("button", { name: "Undo" })).toHaveCount(0);
  await expect(page.getByText(/\+1 XP/)).toHaveCount(0);
  expect(calls).toEqual(["POST", "GET"]);
});
