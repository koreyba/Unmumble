import { expect, test, type Page } from "@playwright/test";
import { buildProgress, type ProgressEvent, type ProgressResponse } from "../../lib/progress/model";
import { predictFirstReviewItem } from "../../app/components/workspace/repeat-format";
import { stubAccount } from "./helpers/account";
import { defaultNewItem, makeReviewBoard, reviewEvaluatedAt } from "./helpers/review";

const timeZone = "Europe/Zagreb";
const now = new Date(reviewEvaluatedAt);
const leaderboard = {
  participants: 4,
  gap: 3,
  rows: [
    { alias: "A52WFB6F", rank: 1, points: 9, me: false },
    { alias: "BNV7RT24", rank: 2, points: 6, me: true },
    { alias: "NY73YQ5W", rank: 2, points: 6, me: false },
    { alias: "ZCH6D7TM", rank: 4, points: 5, me: false },
  ],
};

test.use({ timezoneId: timeZone });

test.beforeEach(async ({ page, isMobile }) => {
  if (isMobile) await page.setViewportSize({ width: 320, height: 740 });
  await page.clock.setFixedTime(now);
  await page.route("**/api/progress/visit", route => route.fulfill({ json: { date: "2026-12-22" } }));
});

async function stubProgress(page: Page, events: ProgressEvent[] = []) {
  const account = { awards: false, waiting: 0, joined: false, goal: 5, offline: false, writes: [] as unknown[] };
  await page.route(/\/api\/progress(?:\?.*)?$/, route => {
    const request = route.request();
    expect(new URL(request.url()).searchParams.get("timeZone")).toBe(timeZone);
    if (account.offline) return route.fulfill({ status: 503, json: { error: "Unavailable" } });
    if (request.method() === "POST") {
      const body = request.postDataJSON();
      if (body.claim) expect(body).toEqual({ accountId: "learner", claim: true });
      else account.writes.push(body);
      if ("goal" in body) account.goal = body.goal;
      if ("joined" in body) account.joined = body.joined;
    }
    const json: ProgressResponse = {
      ...(account.awards ? { newStars: { saved: 1 } } : {}),
      personal: buildProgress(events, now, timeZone, account.goal, {
        tomorrow: events.length,
        visits: ["2026-12-22"], saved: 1, waiting: account.waiting, ready: events.length || account.waiting ? 0 : 1,
        learned: 0, messages: 0, listened: 0, videos: 0,
      }),
      league: account.joined ? leaderboard : null,
    };
    account.awards = false;
    return route.fulfill({ json });
  });
  return account;
}

test("a learner sets a goal, practises a first card and returns to see today's progress", async ({ page }) => {
  const card = { ...defaultNewItem, sourceType: "custom", category: "learning" } as const;
  await stubAccount(page, { phrases: [{ id: card.phraseId, text: card.text, status: "learning_now" }] });
  await page.route("**/api/settings/practice-tour", route => route.fulfill({ json: { accountId: "learner", status: "completed" } }));
  const events: ProgressEvent[] = [];
  const account = await stubProgress(page, events);
  await page.route(/\/api\/practice-memory(?:\?.*)?$/, route => {
    if (route.request().method() === "GET") {
      return route.fulfill({ json: makeReviewBoard({ unpracticed: [card], dueToday: [], problematic: [], upcoming: [] }) });
    }
    const { phraseId, rating } = route.request().postDataJSON();
    expect({ phraseId, rating }).toEqual({ phraseId: card.phraseId, rating: "good" });
    events.push({ phraseId, rating, practicedAt: reviewEvaluatedAt });
    const item = predictFirstReviewItem(card, reviewEvaluatedAt);
    return route.fulfill({ json: {
      board: makeReviewBoard({ dueToday: [], problematic: [], upcoming: [item] }),
      result: { ok: true, eventId: "first", practice: item.practice },
    } });
  });
  await page.goto("/progress");
  const main = page.getByRole("main");
  await expect(main.getByRole("button", { name: "5", exact: true })).toHaveAttribute("aria-pressed", "true");
  const goal = main.getByRole("button", { name: "20", exact: true });
  await goal.click();
  await expect(goal).toHaveAttribute("aria-pressed", "true");
  expect(account.writes).toEqual([{ accountId: "learner", goal: 20 }]);
  await main.getByRole("link", { name: "Review now" }).click();
  await expect(page.getByRole("tab", { name: /^Review/ })).toHaveAttribute("aria-selected", "true");
  await page.getByRole("button", { name: "Add to review: call it a day" }).click();
  await expect(page.getByText("call it a day · Saved — next review tomorrow")).toBeVisible();
  await page.locator(".repeat-board").getByRole("link", { name: "Progress" }).click();
  await expect(goal).toHaveAttribute("aria-pressed", "true");
  await expect(main).toContainText(/1\s*\/\s*20/);
  await expect(main.locator(".progress-goal a")).toHaveAttribute("href", "/library");
  await expect(main).toContainText("Come back to a card on another day");
});

test("Back while a goal save is in flight reconciles the result without sending it twice", async ({ page }) => {
  await stubAccount(page);
  const account = await stubProgress(page);
  await page.route("**/chat", route => route.fulfill({ contentType: "text/html", body: "<main>Chat</main>" }));
  let finish!: () => void;
  const gate = new Promise<void>(resolve => { finish = resolve; });
  let saves = 0;
  await page.route(/\/api\/progress\?/, async route => {
    const goal = route.request().postDataJSON()?.goal;
    if (!goal) return route.fallback();
    saves++;
    await gate;
    account.goal = goal;
    await route.fulfill({ status: 204 });
  });
  await page.goto("/progress");
  const twenty = page.getByRole("button", { name: "20", exact: true });
  try {
    await twenty.click();
    await expect.poll(() => saves).toBe(1);
    await page.locator(".progress-chat a").click();
    await page.waitForURL("**/chat");
    await page.goBack();
    await expect(twenty).toHaveAttribute("aria-pressed", "false");
  } finally {
    finish();
  }
  await expect(twenty).toHaveAttribute("aria-pressed", "true");
  expect(saves).toBe(1);
});

test("joining shows nearby learners and a shared rank, leaving hides the leaderboard", async ({ page }) => {
  await stubAccount(page);
  const events = ["again", "hard", "easy"].flatMap((rating, i) => [
    { phraseId: "p" + i, rating: "good", practicedAt: "2026-12-21T12:00:00.000Z" },
    { phraseId: "p" + i, rating, practicedAt: reviewEvaluatedAt },
  ]).sort((a, b) => a.practicedAt.localeCompare(b.practicedAt));
  const account = await stubProgress(page, events);
  await page.goto("/progress");
  const main = page.getByRole("main");
  const join = main.getByRole("button", { name: "Join leaderboard" });
  const leave = main.getByRole("button", { name: "Leave leaderboard" });
  await expect(main.getByRole("heading", { name: "Achievements" })).toBeVisible();
  await expect(main).toContainText("67%");
  const medals = main.locator(".progress-medal");
  await expect(medals).toHaveCount(6);
  expect(await medals.evaluateAll(items => items.every(item => getComputedStyle(item).backgroundImage !== "none"))).toBe(true);
  await expect(main).not.toContainText("A52WFB6F");
  expect(account.writes).toEqual([]);
  await join.click();
  await expect(main).toContainText("Rank 2 of 4");
  await expect(main).toContainText("Points to catch the next learner · 3");
  for (const { alias } of leaderboard.rows) await expect(main).toContainText(alias);
  await page.reload();
  await expect(leave).toBeVisible();
  await page.evaluate(() => document.fonts.ready);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  account.offline = true;
  await leave.click();
  await expect(main).toContainText("Couldn’t confirm the change");
  await expect(main).toContainText("A52WFB6F");
  account.offline = false;
  await leave.click();
  await expect(join).toBeVisible();
  await expect(main).not.toContainText("A52WFB6F");
  expect(account.writes).toEqual([{ accountId: "learner", joined: true }, { accountId: "learner", joined: false }]);
});

test("a failed load can be retried without changing a preference", async ({ page }) => {
  await stubAccount(page);
  const account = await stubProgress(page);
  account.offline = true;
  await page.goto("/progress");
  await expect(page.getByRole("main")).toContainText("Couldn’t load your progress.");
  account.offline = false;
  await page.getByRole("button", { name: "Try again" }).click();
  await expect(page.getByRole("button", { name: "Join leaderboard" })).toBeVisible();
  expect(account.writes).toEqual([]);
});

test("guests get a sign-in link back to Progress without reading personal history", async ({ page }) => {
  await page.route("**/api/session", route => route.fulfill({ json: { user: null } }));
  const requests: string[] = [];
  page.on("request", request => {
    if (request.url().includes("/api/progress")) requests.push(request.url());
  });
  await page.goto("/progress");
  await expect(page.getByRole("main").getByRole("link", { name: "Sign in with Google" }))
    .toHaveAttribute("href", "/login?returnTo=%2Fprogress");
  expect(requests).toEqual([]);
});

test("the first saved phrase opens To Learn without replacing the preferred Practice tab", async ({ page }) => {
  await stubAccount(page, { phrases: [{ id: "p1", text: "figure out", status: "to_learn" }] });
  await page.route("**/api/settings/practice-tour", route => route.fulfill({ json: { accountId: "learner", status: "completed" } }));
  const account = await stubProgress(page);
  account.waiting = 1;
  await page.goto("/progress");
  await page.evaluate(() => sessionStorage.setItem("unmumble-practice-tab-v1", "learnt"));
  await page.locator(".progress-goal").getByRole("link", { name: "To Learn" }).click();
  await expect(page.getByRole("tab", { name: /^To Learn/ })).toHaveAttribute("aria-selected", "true");
  await expect(page.getByText("figure out", { exact: true }).first()).toBeVisible();
  expect(await page.evaluate(() => sessionStorage.getItem("unmumble-practice-tab-v1"))).toBe("learnt");
});

test("a goal change for a stale session reloads the account and hides the old standings", async ({ page }) => {
  await stubAccount(page);
  const account = await stubProgress(page);
  account.joined = true;
  await page.goto("/progress");
  const main = page.getByRole("main");
  await expect(main).toContainText("A52WFB6F");
  await page.route("**/api/session", route => route.fulfill({ json: { user: null } }));
  await page.route(/\/api\/progress\?/, route => route.fulfill({ status: 409, json: { error: "Account changed." } }));
  await main.getByRole("button", { name: "20", exact: true }).click();
  await expect(main.getByRole("link", { name: "Sign in with Google" })).toBeVisible();
  await expect(main).not.toContainText("A52WFB6F");
});

test.describe("long localized headings", () => {
  test.use({ locale: "de-DE" });

  test("help stays on screen when the XP total wraps below the heading", async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 740 });
    await stubAccount(page);
    const events = Array.from({ length: 10 }, (_, n) => ({
      phraseId: String(n), practicedAt: reviewEvaluatedAt, rating: "good",
    }));
    await stubProgress(page, events);
    await page.goto("/progress");
    await expect(page.getByRole("heading", { name: "Fortschritt" })).toBeVisible();
    await expect(page.locator(".progress-goal a")).toHaveAttribute("href", "/chat");
    const help = page.locator("main .ui-help__trigger");
    await expect(help).toHaveCount(2);
    for (const trigger of await help.all()) {
      await trigger.click();
      const panel = page.getByRole("dialog");
      await expect(panel).toBeInViewport({ ratio: 1 });
      await expect.poll(() => panel.evaluate(el => el.getBoundingClientRect().bottom))
        .toBeLessThanOrEqual(740 - 68); // Leave room for the bottom navigation.
      await page.keyboard.press("Escape");
      await expect(trigger).toBeFocused();
    }
  });
});

test("only new progress moves the ring and only new server awards sparkle", async ({ page }) => {
  await stubAccount(page);
  const events = [{ phraseId: "one", practicedAt: reviewEvaluatedAt, rating: "good" }];
  const account = await stubProgress(page, events);
  account.awards = true;
  await page.goto("/progress");
  const ring = page.locator(".progress-arc");
  await expect(ring).toHaveCSS("animation-name", "progress-draw");
  await expect(page.locator(".progress-stars [data-new=true] svg")).toHaveCSS("animation-name", "progress-pop");
  await expect(page.locator(".progress-award-xp")).toHaveText("+5 XP");
  await expect(page.locator(".progress-streak")).toContainText("Cards scheduled for tomorrow · 1");
  await page.reload();
  await expect(ring).toHaveCSS("animation-name", "none");
  await expect(page.locator(".progress-award-xp")).toHaveCount(0);
  await page.getByRole("button", { name: "10", exact: true }).click();
  await expect(ring).toHaveAttribute("stroke-dashoffset", "90");
  await expect(ring).toHaveCSS("animation-name", "none");
  events.push({ ...events[0], phraseId: "two" });
  await page.reload();
  await expect(ring).toHaveCSS("animation-name", "progress-draw");
  await expect(page.locator(".progress-ring")).toHaveCSS("--previous", "0.1");
});

test("a medal opens its milestones, cycles with keys, and restores focus on Escape", async ({ page }) => {
  await stubAccount(page);
  await stubProgress(page);
  await page.goto("/progress");
  const first = page.locator(".progress-badges button").first();
  await first.focus();
  await page.keyboard.press("Enter");
  const sheet = page.getByRole("dialog");
  await expect(sheet).toHaveAccessibleName("Cards added");
  await expect(sheet).toContainText("To the next star · 24");
  await expect(sheet.locator(".medal-levels [data-earned=true]")).toHaveCount(1);
  const next = sheet.getByRole("button", { name: "Next" });
  await page.keyboard.press("ArrowLeft");
  await expect(sheet.locator("a")).toHaveAttribute("href", "/chat");
  await next.click();
  await expect(sheet).toHaveAccessibleName("Cards added");
  await page.keyboard.press("ArrowRight");
  await expect(sheet.locator("a")).toHaveAttribute("href", "/practice?tab=review");
  await page.keyboard.press("Escape");
  await expect(sheet).toHaveCount(0);
  await expect(first).toBeFocused();
});

test("reduced motion keeps the final ring, new star and medal details usable", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await stubAccount(page);
  const account = await stubProgress(page, [{ phraseId: "one", practicedAt: reviewEvaluatedAt, rating: "good" }]);
  account.awards = true;
  await page.goto("/progress");
  await expect(page.locator(".progress-arc")).toHaveAttribute("stroke-dashoffset", "80");
  await expect(page.locator(".progress-arc")).toHaveCSS("animation-name", "none");
  await expect(page.locator(".progress-stars [data-new=true] svg")).toHaveCSS("animation-name", "none");
  await page.locator(".progress-badges button").first().click();
  await expect(page.locator(".medal-showcase .progress-medal")).toHaveCSS("animation-name", "none");
  await page.getByRole("dialog").getByRole("button", { name: "Close" }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
});

test("narrow screens keep keyboard controls and failed goal saves visible", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 570 });
  await stubAccount(page);
  const account = await stubProgress(page);
  await page.goto("/progress");
  await page.locator(".progress-xp .ui-help__trigger").focus();
  await page.keyboard.press("Enter");
  await page.keyboard.press("Tab");
  await page.keyboard.press("Tab");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "5", exact: true })).toBeFocused();
  const ten = page.getByRole("button", { name: "10", exact: true });
  await ten.press("Space");
  await expect(ten).toHaveAttribute("aria-pressed", "true");
  await expect(ten).toBeFocused();
  account.offline = true;
  await page.getByRole("button", { name: "20", exact: true }).click();
  const alert = page.getByRole("alert");
  await expect(alert).toContainText("Couldn’t confirm the change");
  await expect.poll(() => alert.evaluate(element => element.getBoundingClientRect().bottom)).toBeLessThan(504);
  await expect(ten).toHaveAttribute("aria-pressed", "true");
});
