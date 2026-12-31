import { expect, test, type Locator, type Page } from "@playwright/test";
import { makeReviewBoard } from "./helpers/review";
import { stubAccount } from "./helpers/account";

async function center(locator: Locator) {
  await expect(locator).toBeInViewport();
  const box = (await locator.boundingBox())!;
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
}

async function dragToTarget(page: Page, touch: boolean, text: string, destination: Locator) {
  const row = page.locator(".phrase-row--practice").filter({ hasText: text });
  const start = await center(row.locator(touch ? ".phrase-row__grip" : ".phrase-row__text"));
  const end = await center(destination);
  const preview = page.locator(".practice-drag-preview");
  if (touch) {
    const session = await page.context().newCDPSession(page);
    await session.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [start] });
    await session.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [end] });
    await expect(preview).toHaveText(text);
    await session.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
    await session.detach();
  } else {
    await page.mouse.move(start.x, start.y);
    await page.mouse.down();
    await page.mouse.move(end.x, end.y, { steps: 6 });
    await expect(preview).toHaveText(text);
    await page.mouse.up();
  }
  await expect(preview).toBeHidden();
}

function daysAgoIso(days: number) {
  const now = new Date();
  return new Date(now.getFullYear(), now.getMonth(), now.getDate() - days, 12, 0, 0, 0).toISOString();
}

test("Practice groups phrases by time, collapses persistently, and supports bucket drag-and-drop", async ({ page, isMobile }) => {
  const today = daysAgoIso(0);
  const week = daysAgoIso(3);
  const month = daysAgoIso(15);
  const earlier = daysAgoIso(60);
  await stubAccount(page, { phrases: [
    { id: "p-today", text: "today phrase", status: "learning_now", translation: "сегодня", createdAt: today, updatedAt: today },
    { id: "p-week", text: "week phrase", status: "learning_now", translation: "неделя", createdAt: week, updatedAt: week },
    { id: "p-month", text: "month phrase", status: "learning_now", translation: "месяц", createdAt: month, updatedAt: month },
    { id: "p-earlier", text: "earlier phrase", status: "learning_now", translation: "раньше", createdAt: earlier, updatedAt: earlier },
  ] });

  await page.goto("/practice");
  const groups = page.locator(".practice-time-group");
  await expect(groups).toHaveCount(4);

  // Desktop renders a two-column grid; mobile renders a single column.
  const firstGroup = groups.first();
  const display = await firstGroup.evaluate(el => getComputedStyle(el).display);
  expect(display).toBe(isMobile ? "block" : "grid");

  // Collapse Earlier and verify persistence across reload.
  const earlierToggle = page.getByRole("button", { name: /Earlier/ });
  await earlierToggle.click();
  await expect(earlierToggle).toHaveAttribute("aria-expanded", "false");
  await expect(page.getByText("earlier phrase", { exact: true })).toHaveCount(0);

  await page.reload();
  await expect(earlierToggle).toHaveAttribute("aria-expanded", "false");
  await expect(page.getByText("earlier phrase", { exact: true })).toHaveCount(0);

  // Dragging "week phrase" onto collapsed "Earlier" moves it there and auto-expands Earlier.
  await dragToTarget(page, isMobile, "week phrase", page.locator('.practice-time-group[data-practice-bucket="earlier"]'));
  await expect(earlierToggle).toHaveAttribute("aria-expanded", "true");
  const earlierSection = page.locator('.practice-time-group[data-practice-bucket="earlier"]');
  await expect(earlierSection.locator(".phrase-row__text")).toHaveText(["week phrase", "earlier phrase"]);
  await expect(page.locator(".practice-time-group")).toHaveCount(3);

  // Reload confirms the timestamp change persisted in guest storage.
  await page.reload();
  await expect(earlierSection.locator(".phrase-row__text")).toHaveText(["week phrase", "earlier phrase"]);

  // Active search flattens the list without time headers.
  const search = page.getByRole("searchbox");
  await search.fill("week");
  await expect(page.locator(".practice-time-group")).toHaveCount(0);
  await expect(page.locator(".phrase-row__text")).toHaveText(["week phrase"]);
});

test("signed-in account bucket drag persists updated_at and rolls back on failure", async ({ page, isMobile }) => {
  const user = { id: "learner", email: "practice@example.com", name: "Learner" };
  const today = daysAgoIso(0);
  // Leave room above the noon fixture for a single update instead of a batch reorder.
  await page.clock.setFixedTime(Date.parse(today) + 60_000);
  const phrases = [
    {
      id: "p-today", text: "fresh phrase", status: "learning_now", sourceType: "custom",
      created_at: today, updated_at: today,
      translation: "", pattern: "", ipa: "", context: "", analysis: null,
    },
    {
      id: "p-earlier", text: "vintage phrase", status: "learning_now", sourceType: "custom",
      created_at: daysAgoIso(50), updated_at: daysAgoIso(50),
      translation: "", pattern: "", ipa: "", context: "", analysis: null,
    },
  ];
  const original = phrases[1].updated_at;
  const patches: Array<{ id: string; status: string; updated_at?: string }> = [];
  await page.route("**/api/session", route => route.fulfill({ json: { user } }));
  await page.route("**/api/phrases", route => {
    if (route.request().method() === "GET") return route.fulfill({ json: { user, phrases } });
    const body = route.request().postDataJSON();
    patches.push(body);
    if (patches.length === 1) {
      return route.fulfill({ status: 500, json: { error: "Move failed" } });
    }
    const target = phrases.find(item => item.id === body.id)!;
    target.updated_at = body.updated_at;
    return route.fulfill({ json: { status: body.status, updated_at: body.updated_at } });
  });

  await page.goto("/practice");
  const todayGroup = page.locator('.practice-time-group[data-practice-bucket="today"]');
  const earlierGroup = page.locator('.practice-time-group[data-practice-bucket="earlier"]');
  await expect(todayGroup).toBeVisible();
  await expect(earlierGroup).toBeVisible();

  // First move fails and rolls back.
  const todayHeading = todayGroup.getByRole("button", { name: /Today/ });
  await dragToTarget(page, isMobile, "vintage phrase", todayHeading);
  await expect(page.getByRole("alert")).toContainText("Move failed");
  await expect(earlierGroup.locator(".phrase-row__text")).toHaveText(["vintage phrase"]);

  // Second move succeeds and persists.
  await dragToTarget(page, isMobile, "vintage phrase", todayHeading);
  await expect(page.locator(".practice-time-group")).toHaveCount(0); // Only Today left -> silence threshold flattens!
  await expect(page.locator(".phrase-row__text")).toHaveText(["vintage phrase", "fresh phrase"]);
  expect(patches[1]).toMatchObject({ id: "p-earlier", status: "learning_now", previous_updated_at: original });
  expect(typeof patches[1].updated_at).toBe("string");
});

test("reordering within a time bucket stays inside that bucket and pairs with the sort toggle", async ({ page, isMobile }) => {
  const today = daysAgoIso(0);
  const e1 = daysAgoIso(40);
  const e2 = daysAgoIso(55);
  const e3 = daysAgoIso(70);
  await stubAccount(page, { phrases: [
    { id: "p-today", text: "today phrase", status: "learning_now", translation: "", createdAt: today, updatedAt: today },
    { id: "p-e1", text: "earlier first", status: "learning_now", translation: "", createdAt: e1, updatedAt: e1 },
    { id: "p-e2", text: "earlier second", status: "learning_now", translation: "", createdAt: e2, updatedAt: e2 },
    { id: "p-e3", text: "earlier third", status: "learning_now", translation: "", createdAt: e3, updatedAt: e3 },
  ] });

  await page.goto("/practice");
  const earlierSection = page.locator('.practice-time-group[data-practice-group="earlier"]');
  await expect(earlierSection.locator(".phrase-row__text")).toHaveText([
    "earlier first",
    "earlier second",
    "earlier third",
  ]);

  // Drag "earlier third" onto the top quarter of "earlier first" -> becomes first inside Earlier without escaping.
  const firstRow = earlierSection.locator(".phrase-row--practice").filter({ hasText: "earlier first" });
  const thirdRow = earlierSection.locator(".phrase-row--practice").filter({ hasText: "earlier third" });
  const start = await center(thirdRow.locator(isMobile ? ".phrase-row__grip" : ".phrase-row__text"));
  const targetBox = (await firstRow.boundingBox())!;
  const end = { x: targetBox.x + targetBox.width / 2, y: targetBox.y + 8 };
  if (isMobile) {
    const session = await page.context().newCDPSession(page);
    await session.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [start] });
    await session.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [end] });
    await expect(firstRow).toHaveAttribute("data-drop-position", "before");
    await session.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
    await session.detach();
  } else {
    await page.mouse.move(start.x, start.y);
    await page.mouse.down();
    await page.mouse.move(end.x, end.y, { steps: 6 });
    await expect(firstRow).toHaveAttribute("data-drop-position", "before");
    await page.mouse.up();
  }

  // Still only 2 groups (Today + Earlier), and Earlier now has our new manual order.
  await expect(page.locator(".practice-time-group")).toHaveCount(2);
  await expect(earlierSection.locator(".phrase-row__text")).toHaveText([
    "earlier third",
    "earlier first",
    "earlier second",
  ]);

  // Survives reload.
  await page.reload();
  await expect(earlierSection.locator(".phrase-row__text")).toHaveText([
    "earlier third",
    "earlier first",
    "earlier second",
  ]);

  // 1-click sort toggle mirrors both bucket order and manual order inside Earlier, then restores it.
  await page.getByRole("button", { name: "Added · newest first" }).click();
  await expect(page.locator(".practice-time-group").first()).toHaveAttribute("data-practice-bucket", "earlier");
  await expect(earlierSection.locator(".phrase-row__text")).toHaveText([
    "earlier second",
    "earlier first",
    "earlier third",
  ]);

  await page.getByRole("button", { name: "Added · oldest first" }).click();
  await expect(page.locator(".practice-time-group").first()).toHaveAttribute("data-practice-bucket", "today");
  await expect(earlierSection.locator(".phrase-row__text")).toHaveText([
    "earlier third",
    "earlier first",
    "earlier second",
  ]);
});

test("a long group keeps rows of different heights apart while the page scrolls", async ({ page }) => {
  const today = daysAgoIso(0);
  const week = daysAgoIso(3);
  // Over 50 entries in a group enables virtualization. Today offsets the start of the large group.
  await stubAccount(page, { phrases: Array.from({ length: 80 }, (_, index) => ({
    id: `p-${index}`,
    text: `long list phrase ${index}`,
    status: "learning_now",
    translation: index % 3 ? "a translation that is long enough to take two lines on a phone" : "short",
    context: index % 4 ? `Someone used long list phrase ${index} in a sentence and nobody noticed.` : "",
    createdAt: index ? week : today,
    updatedAt: index ? week : today,
  })) });
  await page.goto("/practice");
  await page.getByRole("tab", { name: /Learning Now/ }).click();
  await expect(page.locator(".practice-virtual-list")).toHaveAttribute("data-total-count", "79");

  const worstOverlap = () => page.evaluate(() => {
    const rows = [...document.querySelectorAll(".practice-virtual-row")]
      .map((row) => row.getBoundingClientRect())
      .sort((a, b) => a.top - b.top);
    return Math.max(...rows.slice(1).map((row, index) => rows[index].bottom - row.top));
  });
  for (const top of [0, 2500, 1200]) {
    await page.evaluate((y) => window.scrollTo(0, y), top);
    await expect.poll(worstOverlap).toBeLessThanOrEqual(1);
    // The heights must also survive the updates that follow a scroll.
    await page.waitForTimeout(300);
    expect(await worstOverlap()).toBeLessThanOrEqual(1);
  }
});

test("group headings sit centered in their hover frame on every tab", async ({ page }) => {
  const today = daysAgoIso(0);
  const week = daysAgoIso(3);
  await stubAccount(page, { phrases: [
    { id: "p-today", text: "today phrase", status: "learning_now", translation: "", createdAt: today, updatedAt: today },
    { id: "p-week", text: "week phrase", status: "learning_now", translation: "", createdAt: week, updatedAt: week },
  ] });
  await page.route("**/api/practice-memory**", route => route.fulfill({ json: makeReviewBoard() }));
  await page.goto("/practice");

  for (const tab of [/Learning Now/, /^Review/]) {
    await page.getByRole("tab", { name: tab }).click();
    const toggles = page.locator(".practice-time-group__toggle");
    await expect(toggles.nth(1)).toBeVisible();
    const frames = await toggles.evaluateAll(elements => elements.map((toggle) => {
      const frame = toggle.getBoundingClientRect();
      const box = (selector: string) => toggle.querySelector(selector)!.getBoundingClientRect();
      const title = box(".practice-time-group__title");
      return {
        left: Math.round(box(".practice-time-group__chevron").left - frame.left),
        right: Math.round(frame.right - box(".practice-time-group__count").right),
        offCenter: Math.round(Math.abs((title.top + title.bottom) / 2 - (frame.top + frame.bottom) / 2)),
      };
    }));
    // The same room on both sides on a phone and on a desktop, open or collapsed.
    expect(frames).toEqual(frames.map(() => ({ left: 8, right: 8, offCenter: 0 })));
    expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
  }
});
