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
    { alias: "A52WFB6F", name: "Леся", rank: 1, points: 9, me: false },
    { alias: "BNV7RT24", name: "Denys", rank: 2, points: 6, me: true },
    { alias: "NY73YQ5W", rank: 2, points: 6, me: false },
    { alias: "ZCH6D7TM", name: "A".repeat(60), rank: 4, points: 5, me: false },
  ],
};

test.use({ timezoneId: timeZone });

test.beforeEach(async ({ page, isMobile }) => {
  if (isMobile) await page.setViewportSize({ width: 320, height: 740 });
  await page.clock.setFixedTime(now);
});

async function stubProgress(page: Page, events: ProgressEvent[] = []) {
  const account = {
    awards: false, waiting: 0, joined: false, shareName: false, goal: 5, offline: false, writes: [] as unknown[],
    chat: { words: 0, withVoice: 0 }, messages: 0, solo: false,
  };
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
      if ("shareName" in body) account.shareName = body.shareName;
    }
    const json: ProgressResponse = {
      ...(account.awards ? { newStars: { saved: 1 } } : {}),
      personal: buildProgress(events, now, timeZone, account.goal, {
        tomorrow: events.length,
        saved: 1, waiting: account.waiting, ready: events.length || account.waiting ? 0 : 1,
        learned: 0, chat: account.chat, messages: account.messages, listened: 0, videos: 0,
      }),
      league: !account.joined ? null : account.solo
        ? { participants: 1, shareName: account.shareName, rows: [{ ...leaderboard.rows[1], rank: 1, points: 0 }] }
        : { ...leaderboard, shareName: account.shareName },
    };
    account.awards = false;
    return route.fulfill({ json });
  });
  return account;
}

test.describe("a new account", () => {
  test.use({ locale: "uk-UA" });

  test("practice, recall and chat are visible before the first saved card", async ({ page }) => {
    await stubAccount(page);
    const json: ProgressResponse = { personal: buildProgress([], now, timeZone, 5), league: null };
    await page.route(/\/api\/progress\?/, route => route.fulfill({ json }));
    await page.goto("/progress");

    await expect(page.locator(".progress-goal a")).toHaveAttribute("href", "/library");
    await expect(page.locator(".progress-streak strong")).toHaveText("0");
    await expect(page.locator(".progress-week")).toBeVisible();
    await expect(page.locator(".progress-bars b")).toHaveText(Array(7).fill("0"));
    const recall = page.locator(".progress-recall");
    await expect(recall.locator("strong")).toHaveText("—");
    await expect(recall.locator("p")).toContainText("Повторіть картку іншого дня");
    await expect(recall.locator("dd")).toHaveText(["0", "0", "0", "0"]);
    const chat = page.locator(".progress-chat");
    await expect(chat.locator("strong")).toHaveText("0 / 3");
    await expect(chat.locator("dd")).toHaveText(["0", "0"]);
    await expect(chat.getByRole("link")).toHaveAttribute("href", "/chat");
    await expect(page.locator(".progress-league")).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  });
});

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
  await expect(main.locator(".progress-streak strong")).toHaveText("1");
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
  await expect(main.locator(".progress-league li[data-me=true]")).toContainText("Denys (BNV7RT24)");
  await expect(main.locator(".progress-league li").first()).toContainText("Леся (A52WFB6F)");
  await expect(main.locator(".progress-league li").nth(2)).not.toContainText("(NY73YQ5W)");
  const sharing = main.getByRole("switch", { name: "Show my first name to other participants" });
  await expect(sharing).toBeChecked();
  await sharing.click();
  await expect(sharing).not.toBeChecked();
  for (const { alias } of leaderboard.rows) await expect(main).toContainText(alias);
  await page.reload();
  await expect(leave).toBeVisible();
  await expect(sharing).not.toBeChecked();
  await page.evaluate(() => document.fonts.ready);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  account.offline = true;
  await leave.click();
  await expect(main).toContainText("Couldn’t confirm the change");
  await expect(main).toContainText("A52WFB6F");
  account.offline = false;
  await leave.click();
  await expect(join).toBeVisible();
  await expect(sharing).not.toBeChecked();
  await expect(main).not.toContainText("A52WFB6F");
  expect(account.writes).toEqual([
    { accountId: "learner", joined: true, shareName: true }, { accountId: "learner", shareName: false },
    { accountId: "learner", joined: false },
  ]);
});

test("joining with a private name still shows my first name to me", async ({ page }) => {
  await stubAccount(page);
  const account = await stubProgress(page);
  await page.goto("/progress");
  const sharing = page.locator(".progress-league").getByRole("switch");
  await sharing.click();
  await expect(sharing).not.toBeChecked();
  expect(account.writes).toEqual([]);
  await page.getByRole("button", { name: "Join leaderboard" }).click();
  await expect(page.locator(".progress-league li[data-me=true]")).toContainText("Denys (BNV7RT24)");
  await expect(sharing).not.toBeChecked();
  expect(account.writes).toEqual([{ accountId: "learner", joined: true, shareName: false }]);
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
    .toHaveAttribute("href", "/sign-in?returnTo=%2Fprogress");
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

test("a non-card practice day advances the streak once while the card goal stays at zero", async ({ page }) => {
  await stubAccount(page);
  const days = [16, 17, 18, 19, 20, 21].map(day => "2026-12-" + day);
  await page.route(/\/api\/progress\?/, route => route.fulfill({ json: {
    personal: buildProgress([], now, timeZone, 5, {
      additionalPracticeDays: days, saved: 0, waiting: 0, ready: 0,
      learned: 0, messages: days.length, listened: 0, videos: 0,
    }),
    league: null,
  } }));
  await page.goto("/progress");
  const streak = page.locator(".progress-streak");
  await expect(streak.getByRole("heading")).toHaveText("Days practiced in a row");
  await expect(streak.locator("strong")).toHaveText("6");
  await expect(streak).toContainText("Practice today for +10 XP");
  await expect(streak).toHaveAttribute("data-arrival", "false");
  days.push("2026-12-22");
  await page.reload();
  await expect(streak.locator("strong")).toHaveText("7");
  await expect(streak.locator("[data-earned=true]")).toHaveCount(7);
  await expect(streak).toContainText("7 days of practice in a row! +10 XP");
  await expect(streak).toHaveAttribute("data-arrival", "true");
  await expect(page.locator(".progress-ring")).toHaveAttribute("aria-valuenow", "0");
  await expect(page.locator(".progress-xp strong")).toHaveText("10");
  await page.reload();
  await expect(streak).toHaveAttribute("data-arrival", "false");
  await expect(page.locator(".progress-xp strong")).toHaveText("10");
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

test("all six medals keep moving past three stars without replaying rewards", async ({ page }) => {
  await stubAccount(page);
  let saved = 149;
  const events = [0, 1].flatMap(days => Array.from({ length: 101 }, (_, index) => ({
    phraseId: String(index), rating: "good",
    practicedAt: new Date(now.getTime() - (1 - days) * 86_400_000).toISOString(),
  })));
  await page.route(/\/api\/progress\?/, route => {
    expect(new URL(route.request().url()).searchParams.get("milestones")).toBe("2");
    const personal = buildProgress(events, now, timeZone, 5, {
      saved, learned: 51, listened: 74, videos: 29, wordUses: 14, messages: 200, waiting: 0, ready: 0,
    });
    return route.fulfill({ json: { personal, league: null } });
  });
  await page.goto("/progress");
  const collection = page.locator(".progress-badges");
  const first = collection.locator("button").first();
  await expect(collection.locator(".progress-count")).toHaveText([
    "149 / 150", "101 / 150", "51 / 75", "74 / 75", "29 / 30", "14 / 15",
  ]);
  await expect(first).toHaveAccessibleName(/Stars earned · 4/);
  await first.click();
  const sheet = page.getByRole("dialog");
  await expect(sheet.locator(".medal-levels > span")).toHaveText(["50", "100", "150", "200"]);
  await expect(sheet).toContainText("To the next star · 1");
  await expect(sheet.locator(".medal-value")).toHaveText("Stars earned · 4 · 20 XP");
  await page.keyboard.press("Escape");
  await expect(first).toBeFocused();

  saved++;
  await page.reload();
  await expect(first.locator(".progress-count")).toHaveText("150 / 200");
  await expect(first).toHaveAccessibleName(/Stars earned · 5/);
  await first.click();
  await expect(sheet.locator(".medal-levels > span")).toHaveText(["100", "150", "200", "250"]);
  await expect(sheet.locator("[data-next=true]")).toHaveText("200");
  await expect(sheet).toContainText("To the next star · 50");
  await expect(page.locator(".progress-award-xp")).toHaveCount(0);
  await page.keyboard.press("Escape");

  saved = 99999;
  await page.reload();
  await expect(first.locator(".progress-count")).toHaveText("99999 / 100000");
  await first.click();
  await expect(sheet.locator(".medal-levels > span")).toHaveCount(4);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});

test("a previous server's two and three star responses show the next reachable target", async ({ page }) => {
  await stubAccount(page);
  const personal = buildProgress([], now, timeZone, 5);
  const badges = personal.badges.map(b => {
    if (b.id === "saved") return { ...b, count: 75, stars: 2, next: 100 };
    if (b.id === "learned") return { ...b, count: 50, stars: 3, next: null };
    return b;
  });
  await page.route(/\/api\/progress\?/, route => route.fulfill({
    json: { personal: { ...personal, badges, stars: 5, xp: 25 }, league: null },
  }));
  await page.goto("/progress");
  await expect(page.locator(".progress-xp strong")).toHaveText("35");
  await expect(page.locator(".progress-count").nth(2)).toHaveText("50 / 75");
  await page.locator(".progress-badges button").first().click();
  await expect(page.getByRole("dialog").locator("[data-next=true]")).toHaveText("100");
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

test("chat stays above the leaderboard with and without other scores", async ({ page, isMobile }) => {
  await stubAccount(page);
  if (!isMobile) await page.setViewportSize({ width: 761, height: 900 });
  let leader = true;
  await page.route(/\/api\/progress\?/, route => route.fulfill({ json: {
    personal: buildProgress([], now, timeZone, 5),
    league: { participants: 2, rows: [
      { alias: "A52WFB6F", rank: 1, points: 1, me: leader },
      { alias: "BNV7RT24", rank: 2, points: 0, me: !leader },
    ] },
  } }));
  const cards = page.locator(".progress-chat, .progress-league");
  async function checkLayout() {
    await expect(cards).toHaveCount(2);
    const [chat, league] = await cards.evaluateAll(items => items.map(card => {
      const { x, width, top, bottom } = card.getBoundingClientRect();
      return { x, width, top, bottom, overflow: card.scrollWidth > card.clientWidth };
    }));
    expect(chat.x).toBe(league.x);
    expect(chat.width).toBe(league.width);
    expect(chat.bottom).toBeLessThan(league.top);
    expect(chat.overflow || league.overflow).toBe(false);
  }

  await page.goto("/progress");
  await expect(page.locator(".progress-alias")).toContainText("A52WFB6F");
  await checkLayout();

  leader = false;
  await page.reload();
  await expect(page.locator(".progress-league li")).toHaveCount(2);
  await expect(page.locator(".progress-league [data-me=true]")).toContainText("BNV7RT24");
  await checkLayout();
});

test("the chat target caps its steps at three and a solo learner gets a next action", async ({ page }) => {
  await stubAccount(page);
  const account = await stubProgress(page);
  account.joined = true;
  account.solo = true;
  account.chat = { words: 5, withVoice: 0 };
  account.messages = 50;
  await page.goto("/progress");
  const chat = page.locator(".progress-chat");
  const league = page.locator(".progress-league");
  const filled = chat.locator(".progress-steps [data-filled=true]");
  await expect(chat.locator(".progress-summary strong")).toHaveText("5");
  await expect(filled).toHaveCount(3);
  await expect(chat.getByText("Goal reached!")).toBeVisible();
  await expect(chat.locator("dd")).toHaveText(["50", "0"]);
  await expect(chat.getByRole("link")).toHaveAttribute("href", "/chat");
  await expect(league).toContainText("Practise a card to get a rank");
  await expect(league).toContainText("Denys (BNV7RT24)");
  await expect(league.getByRole("list")).toHaveCount(0);
  await expect(league.getByRole("link")).toHaveAttribute("href", "/practice?tab=review");
  await expect(league.getByRole("button", { name: "Leave leaderboard" })).toBeVisible();

  account.solo = false;
  account.chat = { words: 2, withVoice: 1 };
  await page.reload();
  await expect(filled).toHaveCount(2);
  await expect(chat.getByText("Goal reached!")).toHaveCount(0);
  await expect(chat.locator("dd")).toHaveText(["50", "1"]);
  await expect(league.getByRole("listitem")).toHaveCount(4);
  await expect(league.locator("[data-rank='2']")).toHaveCount(2);
});

test("card lifts and chart highlights respect the pointer and motion preference", async ({ page }) => {
  await stubAccount(page);
  await stubProgress(page, ["again", "good"].flatMap((rating, i) => [
    { phraseId: "word-" + i, practicedAt: "2026-12-21T12:00:00.000Z", rating: "good" },
    { phraseId: "word-" + i, practicedAt: reviewEvaluatedAt, rating },
  ]).sort((a, b) => a.practicedAt.localeCompare(b.practicedAt)));
  await page.goto("/progress");
  const week = page.locator(".progress-week");
  const bar = week.locator("li").last();
  const number = bar.locator("b");
  await expect(week).toBeVisible();
  const canHover = await page.evaluate(() => matchMedia("(hover: hover) and (pointer: fine)").matches);
  await bar.hover();
  if (canHover) {
    await expect(week).toHaveCSS("transform", "matrix(1, 0, 0, 1, 0, -3)");
    await expect(number).not.toHaveCSS("transform", "none");
    await page.locator(".progress-recall dt").first().hover();
    await expect(page.locator('.progress-meter [data-rating="good"]')).toHaveCSS("opacity", "0.45");
    await expect(page.locator('.progress-meter [data-rating="again"]')).toHaveCSS("opacity", "1");
    await page.locator(".progress-ring span").hover();
    await expect(page.locator(".progress-ring span")).not.toHaveCSS("transform", "none");
  } else {
    await expect(week).toHaveCSS("transform", "none");
  }
  await page.emulateMedia({ reducedMotion: "reduce" });
  await bar.hover();
  await expect(week).toHaveCSS("transform", "none");
  await expect(number).toHaveCSS("transform", "none");
});

test.describe("long chat statistics", () => {
  test.use({ locale: "uk-UA" });

  test("chat counts stay aligned and never wrap between digits", async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 640 });
    await stubAccount(page);
    const account = await stubProgress(page);
    account.chat = { words: 101, withVoice: 39 };
    account.messages = 123456;
    await page.goto("/progress");
    const counts = page.locator(".progress-chat dd");
    await expect(counts).toHaveText(["123456", "39"]);
    const [first, second] = await counts.evaluateAll(elements => elements.map(el => {
      const range = document.createRange();
      range.selectNodeContents(el);
      return { right: el.getBoundingClientRect().right, lines: range.getClientRects().length };
    }));
    expect(second.right).toBeCloseTo(first.right);
    expect([first.lines, second.lines]).toEqual([1, 1]);
  });
});
