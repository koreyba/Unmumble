import { expect, test } from "@playwright/test";
import { stubCatalog } from "./helpers/catalog";
import { defaultDueItem, defaultNewItem, makeReviewBoard as makeBoard, reviewEvaluatedAt as evaluatedAt } from "./helpers/review";

test("guest Review tab works on sample cards without an account", async ({ page }) => {
  const accountRequests: string[] = [];
  await stubCatalog(page);
  await page.route("**/api/practice-memory**", (route) => {
    accountRequests.push(route.request().url());
    return route.fulfill({ status: 401, json: { error: "Sign in" } });
  });
  await page.goto("/practice");
  const tab = page.getByRole("tab", { name: "Review" });
  await tab.click();

  const notice = page.locator(".repeat-examples");
  await expect(notice).toContainText("These are example words");
  await expect(notice.getByRole("link", { name: "Sign in with Google" })).toBeVisible();
  const due = page.locator(".repeat-due");
  await expect(due.locator(".repeat-row")).toHaveCount(3);
  // The count would claim that a new visitor already has words to review.
  await expect(tab.locator(".library-format-count")).toHaveCount(0);

  await page.getByRole("button", { name: "Review settings" }).click();
  await expect(page.getByRole("switch", { name: "Move to Learned automatically" })).toBeChecked();
  await page.keyboard.press("Escape");

  const card = due.locator('[data-phrase-id="example-figure-out"]');
  await card.getByRole("button", { name: "Show translation" }).click();
  await expect(card.locator(".repeat-row__translation")).toHaveText("find the answer, understand");
  await card.getByRole("button", { name: /^Good/ }).click();
  await expect(page.getByText(/figure out · Saved — next review/)).toBeVisible();
  await expect(due.locator(".repeat-row")).toHaveCount(2);
  await page.getByRole("button", { name: "Undo" }).click();
  await expect(due.locator(".repeat-row")).toHaveCount(3);

  await due.locator('[data-phrase-id="example-run-into"]').getByRole("button", { name: "History" }).click();
  await expect(page.locator(".repeat-history__item")).toHaveCount(3);
  expect(accountRequests).toEqual([]);
});

test("a guest reviews their own Learning Now words and keeps the schedule after a reload", async ({ page }) => {
  await stubCatalog(page);
  await page.addInitScript(() => {
    if (window.localStorage.getItem("unmumble-guest-library-v1")) return;
    window.localStorage.setItem("unmumble-guest-library-v1", JSON.stringify({
      version: 2,
      statuses: { "fixture-atom-1": "learning_now", "fixture-atom-2": "learning_now" },
      statusUpdatedAt: {
        "fixture-atom-1": "2026-12-20T12:00:00.000Z",
        "fixture-atom-2": "2026-12-19T12:00:00.000Z",
      },
      catalogTranslations: { "fixture-atom-1": "сказать ему" },
    }));
  });
  await page.goto("/practice");
  await page.getByRole("tab", { name: /Review/ }).click();
  const unpracticed = page.locator(".repeat-unpracticed");
  await expect(unpracticed.locator(".repeat-row")).toHaveCount(2);

  await unpracticed.getByRole("button", { name: "Add to review: tell him" }).click();
  await expect(page.getByText("tell him · Saved — next review tomorrow")).toBeVisible();
  await unpracticed.getByRole("button", { name: "Add to learned: a couple of" }).click();
  await expect(page.getByText("a couple of · Moved to Learned")).toBeVisible();
  await expect(page.getByRole("tab", { name: /Learned/ })).toContainText("1");

  await page.reload();
  await page.locator(".repeat-upcoming").getByRole("button", { name: /^Upcoming/ }).click();
  await expect(page.locator(".repeat-upcoming .repeat-row")).toHaveCount(1);
  await expect(page.locator(".repeat-upcoming")).toContainText("tell him");
  await expect(page.locator(".repeat-examples")).toHaveCount(0);
  await expect(page.locator(".repeat-unpracticed")).toHaveCount(0);
});

test("signed-in Review tab shows sections, hides translations until revealed, rates, and deletes history", async ({ page }) => {
  let board = makeBoard();
  let historyEntries = [
    { eventId: "e-2", rating: "again", errorContext: "confused with run across", practicedAt: "2026-12-20T12:00:00.000Z" },
    { eventId: "e-1", rating: "good", errorContext: "", practicedAt: "2026-12-18T12:00:00.000Z" },
  ];

  await stubCatalog(page);
  await page.route("**/api/session", (route) => route.fulfill({
    json: { user: { id: "u1", email: "user@example.org", name: "User" } },
  }));
  await page.route("**/api/phrases", (route) => route.fulfill({
    json: {
      user: { id: "u1", email: "user@example.org", name: "User" },
      phrases: [
        { id: "p-due", text: "run into", status: "learning_now", sourceType: "custom", translation: "случайно встретить", context: "", created_at: evaluatedAt, updated_at: evaluatedAt },
      ],
    },
  }));
  const seenTimeZones: { get: string[]; post: Array<string | undefined>; patch: Array<string | undefined>; del: Array<string | undefined> } = {
    get: [],
    post: [],
    patch: [],
    del: [],
  };
  await page.route(/^https?:\/\/[^/]+\/api\/practice-memory(?:\?.*)?$/, async (route) => {
    if (route.request().method() === "GET") {
      seenTimeZones.get.push(new URL(route.request().url()).searchParams.get("timeZone") ?? "");
      await route.fulfill({ json: board });
      return;
    }
    const payload = route.request().postDataJSON() as { phraseId: string; rating: string; timeZone?: string };
    seenTimeZones.post.push(payload.timeZone);
    expect(payload).toMatchObject({ phraseId: "p-due", rating: "good" });
    board = makeBoard({ dueToday: [] });
    await route.fulfill({
      json: {
        result: {
          ok: true,
          debounced: true,
          eventId: "e-1",
          previousEvent: { rating: "again", errorContext: "confused with run across" },
          nextEvent: { rating: "good", errorContext: "" },
          practice: { nextReviewAt: "2026-12-25T12:00:00.000Z" },
        },
        board,
      },
    });
  });
  await page.route("**/api/practice-memory/history**", async (route) => {
    if (route.request().method() === "GET") {
      await route.fulfill({ json: { ok: true, entries: historyEntries, nextCursor: null, hasMore: false } });
      return;
    }
    if (route.request().method() === "PATCH") {
      const payload = route.request().postDataJSON() as {
        phraseId: string;
        eventId: string;
        rating: string;
        errorContext: string;
        expected: { rating: string; errorContext: string };
        timeZone?: string;
      };
      seenTimeZones.patch.push(payload.timeZone);
      expect(payload).toMatchObject({
        phraseId: "p-due",
        eventId: "e-1",
        rating: "again",
        errorContext: "confused with run across",
        expected: { rating: "good", errorContext: "" },
      });
      board = makeBoard();
      await route.fulfill({ json: { restored: true, phraseId: "p-due", eventId: "e-1", board } });
      return;
    }
    const payload = route.request().postDataJSON() as { phraseId: string; eventId: string; timeZone?: string };
    seenTimeZones.del.push(payload.timeZone);
    expect(payload).toMatchObject({ phraseId: "p-due", eventId: "e-2" });
    historyEntries = historyEntries.filter((entry) => entry.eventId !== payload.eventId);
    board = makeBoard({
      dueToday: [{
        ...board.dueToday[0],
        practice: {
          ...board.dueToday[0].practice,
          practiceCount: 1,
          successCount: 1,
          failureCount: 0,
          ratings: { again: 0, hard: 0, good: 1, easy: 0 },
          lastRating: "good",
          lastErrorContext: "",
        },
      }],
    });
    await route.fulfill({ json: { deleted: true, phraseId: "p-due", eventId: "e-2", practice: board.dueToday[0].practice, board } });
  });

  await page.goto("/practice");
  const reviewTab = page.getByRole("tab", { name: /Review/ });
  await expect(reviewTab).toContainText("1");
  await reviewTab.click();

  const dueToggle = page.locator(".repeat-due").getByRole("button", { name: /^Review today/ });
  await expect(dueToggle).toHaveAttribute("aria-expanded", "true");
  await expect(page.getByRole("heading", { name: "Struggling" })).toBeHidden();
  await expect(page.getByRole("button", { name: "Open filters" })).toBeHidden();
  await expect(page.getByRole("button", { name: /Added/ })).toBeHidden();
  await expect(page.getByText("confused with run across")).toBeVisible();
  await expect(page.getByText("случайно встретить")).toBeHidden();
  await expect(page.locator(".repeat-row[data-phrase-id='p-due']").getByText("Struggling")).toBeVisible();

  // Review today is open by default and collapses like the other groups.
  await dueToggle.click();
  await expect(dueToggle).toHaveAttribute("aria-expanded", "false");
  await expect(page.getByText("confused with run across")).toBeHidden();
  await dueToggle.click();
  await expect(dueToggle).toHaveAttribute("aria-expanded", "true");
  await expect(page.getByText("confused with run across")).toBeVisible();

  // Upcoming is collapsed by default; Struggling filter switches it to an open section and hides non-struggling items.
  const upcomingToggle = page.locator(".repeat-upcoming").getByRole("button", { name: /^Upcoming/ });
  await expect(upcomingToggle).toHaveAttribute("aria-expanded", "false");
  const assertPopoverInBounds = async (label: string) => {
    const trigger = page.getByRole("button", { name: label }).first();
    await trigger.click();
    const popover = page.getByRole("dialog").last();
    await expect(popover).toBeVisible();
    const inside = await popover.evaluate((el) => {
      const rect = el.getBoundingClientRect();
      return rect.left >= 0 && rect.right <= window.innerWidth + 1;
    });
    expect(inside, `${label} popover should stay within viewport`).toBe(true);
    const overflowWhileOpen = await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth);
    expect(overflowWhileOpen, `${label} popover should not overflow horizontally`).toBe(true);
    await page.keyboard.press("Escape");
    await expect(popover).toBeHidden();
    await expect(trigger).toBeFocused();
  };
  await assertPopoverInBounds("Explain How Review works");
  await assertPopoverInBounds("Explain Struggling");
  await page.getByRole("button", { name: /^Struggling/ }).click();
  await expect(upcomingToggle).toHaveAttribute("aria-expanded", "true");
  await expect(page.getByText("put off")).toBeVisible();
  await expect(page.getByText("figure out")).toBeHidden();
  await page.getByRole("button", { name: "All", exact: true }).click();
  await expect(upcomingToggle).toHaveAttribute("aria-expanded", "false");
  await upcomingToggle.click();
  await expect(page.getByText("figure out")).toBeVisible();

  // History dialog: deleting 1 of 2 entries keeps sheet open and refreshes header stats from board.
  const dueCard = page.locator(".repeat-row[data-phrase-id='p-due']");
  await dueCard.getByRole("button", { name: "History" }).click();
  const dialog = page.getByRole("dialog", { name: "Practice history" });
  await expect(dialog.getByText("3 total · 1 ok · 2 missed")).toBeVisible();
  await expect(dialog.getByText("confused with run across")).toBeVisible();
  await dialog.getByRole("button", { name: "Delete entry" }).first().click();
  await expect(dialog).toBeVisible();
  await expect(dialog.getByText("1 total · 1 ok · 0 missed")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();

  // Reveal context independently without spoiling translation, then toggle off; also verify no duplicates when translation opens.
  const contextBtn = dueCard.getByRole("button", { name: "Show context" });
  await expect(contextBtn).toHaveAttribute("aria-expanded", "false");
  await contextBtn.click();
  await expect(dueCard.getByRole("button", { name: "Hide context" })).toHaveAttribute("aria-expanded", "true");
  await expect(dueCard.getByText("I ran into Alex yesterday.")).toBeVisible();
  await expect(dueCard.getByText("случайно встретить")).toBeHidden();

  // Reveal translation, verify single context copy, nextDays & rating legend popover bounds, and rate Good.
  const revealBtn = dueCard.getByRole("button", { name: "Show translation" });
  await expect(revealBtn).toHaveAttribute("aria-expanded", "false");
  await revealBtn.click();
  await expect(dueCard.getByRole("button", { name: "Hide translation" })).toHaveAttribute("aria-expanded", "true");
  await expect(dueCard.getByText("случайно встретить")).toBeVisible();
  await expect(dueCard.getByText("I ran into Alex yesterday.")).toHaveCount(1);
  await expect(dueCard.getByRole("button", { name: /Good\s*3 d/ })).toBeVisible();
  await assertPopoverInBounds("Explain Review — run into");
  await dueCard.getByRole("button", { name: /Good/ }).click();
  await expect(page.getByText("All caught up for today.")).toBeVisible();
  // Undo stays available even on a debounced session overwrite and restores the previous card.
  await page.getByRole("button", { name: "Undo" }).click();
  await expect(page.locator(".repeat-row[data-phrase-id='p-due']")).toBeVisible();

  // Upcoming (already expanded earlier) item without context displays "No context".
  const upNoContext = page.locator(".repeat-row[data-phrase-id='p-up']");
  await upNoContext.getByRole("button", { name: "Show context" }).click();
  await expect(upNoContext.getByText("No context")).toBeVisible();

  // Ensure no horizontal overflow at current viewport (desktop and mobile projects).
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth);
  expect(overflow).toBe(true);

  const browserTz = await page.evaluate(() => Intl.DateTimeFormat().resolvedOptions().timeZone);
  expect(seenTimeZones.get.length).toBeGreaterThan(0);
  expect(seenTimeZones.get.every((tz) => tz === browserTz)).toBe(true);
  expect(seenTimeZones.post).toEqual([browserTz]);
  expect(seenTimeZones.patch).toEqual([browserTz]);
  expect(seenTimeZones.del).toEqual([browserTz]);
});

test("Review tab adds a word to review with one button and Undo returns it", async ({ page }) => {
  const extra = Array.from({ length: 11 }, (_, index) => ({
    ...defaultNewItem, phraseId: `p-extra-${index}`, text: `extra phrase ${index}`,
  }));
  const fresh = makeBoard({ dueToday: [], problematic: [], upcoming: [], unpracticed: [defaultNewItem, ...extra] });
  const practice = {
    ...defaultDueItem.practice,
    practiceCount: 1,
    successCount: 1,
    failureCount: 0,
    ratings: { again: 0, hard: 0, good: 1, easy: 0 },
    lastRating: "good",
    lastErrorContext: "",
    lastPracticedAt: evaluatedAt,
    nextReviewAt: "2026-12-23T12:00:00.000Z",
  };
  const rated = makeBoard({
    dueToday: [], problematic: [], upcoming: [{ ...defaultNewItem, practice }], unpracticed: extra,
  });
  await stubCatalog(page);
  await page.route("**/api/session", (route) => route.fulfill({
    json: { user: { id: "u1", email: "user@example.org", name: "User" } },
  }));
  await page.route("**/api/phrases", (route) => route.fulfill({
    json: { user: { id: "u1", email: "user@example.org", name: "User" }, phrases: [] },
  }));
  await page.route(/^https?:\/\/[^/]+\/api\/practice-memory(?:\?.*)?$/, async (route) => {
    if (route.request().method() === "GET") {
      await route.fulfill({ json: fresh });
      return;
    }
    expect(route.request().postDataJSON()).toMatchObject({ phraseId: "p-new", rating: "good" });
    await route.fulfill({ json: { result: { ok: true, debounced: false, eventId: "e-first", practice }, board: rated } });
  });
  await page.route("**/api/practice-memory/history**", async (route) => {
    expect(route.request().method()).toBe("DELETE");
    expect(route.request().postDataJSON()).toMatchObject({ phraseId: "p-new", eventId: "e-first" });
    await route.fulfill({ json: { deleted: true, board: fresh } });
  });

  await page.goto("/practice");
  await page.getByRole("tab", { name: /Review/ }).click();
  const section = page.locator(".repeat-unpracticed");
  await expect(section.getByRole("heading")).toContainText("Not in review yet");
  await expect(section.getByRole("heading")).toContainText("12");
  // Nothing is scheduled yet, so an empty Review today would only be noise.
  await expect(page.locator(".repeat-due")).toHaveCount(0);
  await expect(section.locator(".repeat-row")).toHaveCount(10);
  await section.getByRole("button", { name: "Show 2 more" }).click();
  await expect(section.locator(".repeat-row")).toHaveCount(12);

  const card = section.locator(".repeat-row[data-phrase-id='p-new']");
  await expect(card.getByRole("button", { name: "History" })).toHaveCount(0);
  // The translation is optional here, and grades wait until the first real review.
  await card.getByRole("button", { name: "Show translation" }).click();
  await expect(card.getByText("закончить на сегодня")).toBeVisible();
  await expect(card.locator(".repeat-rating-btn[data-rating]")).toHaveCount(0);
  await card.getByRole("button", { name: "Add to review: call it a day" }).click();
  await expect(page.getByText("call it a day · Saved — next review tomorrow")).toBeVisible();
  await expect(section.getByRole("heading")).toContainText("11");
  await expect(card).toHaveCount(0);
  await expect(page.locator(".repeat-upcoming")).toContainText("1");

  await page.getByRole("button", { name: "Undo" }).click();
  await expect(card).toBeVisible();
  await expect(section.getByRole("heading")).toContainText("12");
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth);
  expect(overflow).toBe(true);
});

test("Add to learned takes a word out of Review and Undo brings it back", async ({ page }) => {
  const fresh = makeBoard({ dueToday: [], problematic: [], upcoming: [], unpracticed: [defaultNewItem] });
  const statuses: string[] = [];
  await stubCatalog(page);
  await page.route("**/api/session", (route) => route.fulfill({
    json: { user: { id: "u1", email: "user@example.org", name: "User" } },
  }));
  await page.route("**/api/phrases", async (route) => {
    if (route.request().method() === "PATCH") {
      const payload = route.request().postDataJSON() as { id: string; status: string };
      expect(payload.id).toBe("p-new");
      statuses.push(payload.status);
      await route.fulfill({ json: { ok: true, status: payload.status, translation: defaultNewItem.translation, updated_at: evaluatedAt } });
      return;
    }
    await route.fulfill({
      json: {
        user: { id: "u1", email: "user@example.org", name: "User" },
        phrases: [{
          id: "p-new", text: defaultNewItem.text, status: "learning_now", sourceType: "custom",
          translation: defaultNewItem.translation, context: "", created_at: evaluatedAt, updated_at: evaluatedAt,
        }],
      },
    });
  });
  await page.route(/^https?:\/\/[^/]+\/api\/practice-memory(?:\?.*)?$/, (route) => route.fulfill({ json: fresh }));

  await page.goto("/practice");
  await page.getByRole("tab", { name: /Review/ }).click();
  const card = page.locator(".repeat-row[data-phrase-id='p-new']");
  await expect(card.getByRole("button", { name: "Add to review: call it a day" })).toBeVisible();
  await card.getByRole("button", { name: "Add to learned: call it a day" }).click();
  await expect(page.getByText("call it a day · Moved to Learned")).toBeVisible();
  await expect(card).toHaveCount(0);
  await expect(page.getByRole("tab", { name: /^Learned/ })).toContainText("1");
  await expect(page.getByRole("tab", { name: /^Learning Now/ })).toContainText("0");

  await page.getByRole("button", { name: "Undo" }).click();
  await expect(card).toBeVisible();
  await expect(page.getByRole("tab", { name: /^Learning Now/ })).toContainText("1");
  expect(statuses).toEqual(["learnt", "learning_now"]);
});

test("Add to learned keeps a board that loaded while it was saving", async ({ page }) => {
  let boardLoads = 0;
  let finishLoad = () => {};
  let finishSave = () => {};
  const loadGate = new Promise<void>((resolve) => { finishLoad = resolve; });
  const saveGate = new Promise<void>((resolve) => { finishSave = resolve; });
  await stubCatalog(page);
  await page.route("**/api/session", (route) => route.fulfill({
    json: { user: { id: "u1", email: "user@example.org", name: "User" } },
  }));
  await page.route("**/api/phrases", async (route) => {
    if (route.request().method() === "PATCH") {
      await saveGate;
      await route.fulfill({ json: { ok: true, status: "learnt", updated_at: evaluatedAt } });
      return;
    }
    await route.fulfill({ json: { user: { id: "u1", email: "user@example.org", name: "User" }, phrases: [] } });
  });
  let reopened = false;
  await page.route(/^https?:\/\/[^/]+\/api\/practice-memory(?:\?.*)?$/, async (route) => {
    boardLoads += 1;
    if (!reopened) {
      await route.fulfill({ json: makeBoard({ problematic: [], upcoming: [], unpracticed: [defaultNewItem] }) });
      return;
    }
    await loadGate;
    // Meanwhile the due word was reviewed elsewhere, for example in the AI chat.
    await route.fulfill({ json: makeBoard({ dueToday: [], problematic: [], upcoming: [], unpracticed: [defaultNewItem] }) });
  });

  await page.goto("/practice");
  await page.getByRole("tab", { name: /Review/ }).click();
  const dueCard = page.locator(".repeat-row[data-phrase-id='p-due']");
  const newCard = page.locator(".repeat-row[data-phrase-id='p-new']");
  await expect(dueCard).toBeVisible();
  await page.waitForLoadState("networkidle");
  await page.getByRole("tab", { name: /^Learned/ }).click();
  reopened = true;
  const loadsBefore = boardLoads;
  await page.getByRole("tab", { name: /Review/ }).click();
  await expect.poll(() => boardLoads).toBeGreaterThan(loadsBefore);
  await newCard.getByRole("button", { name: "Add to learned: call it a day" }).click();
  finishLoad();
  await expect(dueCard).toHaveCount(0);
  finishSave();
  await expect(page.getByText("call it a day · Moved to Learned")).toBeVisible();
  await expect(newCard).toHaveCount(0);
  await expect(dueCard).toHaveCount(0);
});

test("the automatic move setting is saved, explained and applied to the next review", async ({ page }) => {
  const due = { ...defaultDueItem, problematic: false, nextDays: { again: 1, hard: 80, good: 196, easy: 400 } };
  let board = makeBoard({ dueToday: [due], problematic: [], upcoming: [], autoMoveToLearned: false });
  let failNextSave = true;
  await stubCatalog(page);
  await page.route("**/api/session", (route) => route.fulfill({
    json: { user: { id: "u1", email: "user@example.org", name: "User" } },
  }));
  await page.route("**/api/phrases", (route) => route.fulfill({
    json: {
      user: { id: "u1", email: "user@example.org", name: "User" },
      phrases: [{
        id: "p-due", text: due.text, status: "learning_now", sourceType: "custom",
        translation: due.translation, context: "", created_at: evaluatedAt, updated_at: evaluatedAt,
      }],
    },
  }));
  await page.route("**/api/practice-memory/settings", async (route) => {
    expect(route.request().method()).toBe("PUT");
    expect(route.request().postDataJSON()).toEqual({ autoMoveToLearned: true });
    if (failNextSave) {
      failNextSave = false;
      await route.fulfill({ status: 500, json: { error: "nope" } });
      return;
    }
    board = { ...board, autoMoveToLearned: true };
    await route.fulfill({ json: { autoMoveToLearned: true } });
  });
  await page.route(/^https?:\/\/[^/]+\/api\/practice-memory(?:\?.*)?$/, async (route) => {
    if (route.request().method() === "GET") {
      await route.fulfill({ json: board });
      return;
    }
    await route.fulfill({
      json: {
        result: {
          ok: true, debounced: false, eventId: "e-last", movedToLearned: true,
          practice: { ...due.practice, nextReviewAt: "2027-07-06T12:00:00.000Z" },
        },
        board: makeBoard({ dueToday: [], problematic: [], upcoming: [], unpracticed: [defaultNewItem], autoMoveToLearned: true }),
      },
    });
  });
  await page.route("**/api/practice-memory/history**", (route) => route.fulfill({ json: { deleted: true, board } }));

  await page.goto("/practice");
  await page.getByRole("tab", { name: /Review/ }).click();
  const toggle = page.getByRole("switch", { name: "Move to Learned automatically" });
  const settingsButton = page.getByRole("button", { name: "Review settings" });
  const settings = page.getByRole("dialog", { name: "Review settings" });
  await expect(settingsButton).toBeVisible();
  await expect(toggle).toHaveCount(0);
  await settingsButton.click();
  await expect(toggle).not.toBeChecked();
  await expect(settings).toContainText("90 days");
  expect(await settings.evaluate((el) => {
    const rect = el.getBoundingClientRect();
    return rect.left >= 0 && rect.right <= window.innerWidth + 1;
  })).toBe(true);

  // A failed save must not leave the switch showing a value the server does not have.
  await toggle.click();
  await expect(settings.getByText("Could not save the setting.")).toBeVisible();
  await expect(toggle).not.toBeChecked();
  await toggle.click();
  await expect(toggle).toBeChecked();
  await expect(page.getByText("Could not save the setting.")).toBeHidden();
  await page.keyboard.press("Escape");
  await expect(settings).toBeHidden();
  await expect(settingsButton).toBeFocused();

  const dueCard = page.locator(".repeat-row[data-phrase-id='p-due']");
  await dueCard.getByRole("button", { name: "Show translation" }).click();
  await dueCard.getByRole("button", { name: /Good/ }).click();
  await expect(page.getByText("run into · Moved to Learned")).toBeVisible();
  await expect(dueCard).toHaveCount(0);
  await expect(page.getByRole("tab", { name: /^Learned/ })).toContainText("1");
  await page.getByRole("button", { name: "Undo" }).click();
  await expect(dueCard).toBeVisible();
  await expect(page.getByRole("tab", { name: /^Learned/ })).toContainText("0");
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);
});

test("Review tab handles Struggling reaching zero and Upcoming 0 -> 1 cleanly", async ({ page }) => {
  let board = makeBoard({ problematic: [], upcoming: [] });
  await stubCatalog(page);
  await page.route("**/api/session", (route) => route.fulfill({
    json: { user: { id: "u1", email: "user@example.org", name: "User" } },
  }));
  await page.route("**/api/phrases", (route) => route.fulfill({
    json: { user: { id: "u1", email: "user@example.org", name: "User" }, phrases: [] },
  }));
  await page.route(/^https?:\/\/[^/]+\/api\/practice-memory(?:\?.*)?$/, async (route) => {
    if (route.request().method() === "GET") {
      await route.fulfill({ json: board });
      return;
    }
    const moved = {
      ...board.dueToday[0],
      problematic: false,
      practice: { ...board.dueToday[0].practice, nextReviewAt: "2026-12-26T12:00:00.000Z", lastRating: "easy" },
    };
    board = makeBoard({ dueToday: [], problematic: [], upcoming: [moved] });
    await route.fulfill({
      json: {
        result: { ok: true, debounced: false, eventId: "e-new", practice: moved.practice },
        board,
      },
    });
  });

  await page.goto("/practice");
  await page.getByRole("tab", { name: /Review/ }).click();
  await page.getByRole("button", { name: /^Struggling/ }).click();
  const dueCard = page.locator(".repeat-row[data-phrase-id='p-due']");
  await dueCard.getByRole("button", { name: "Show translation" }).click();
  await dueCard.getByRole("button", { name: /Easy/ }).click();
  await expect(page.getByText("All caught up for today.")).toBeVisible();
  await expect(page.getByRole("button", { name: "Reset filters" })).toBeVisible();
  await page.getByRole("button", { name: "Reset filters" }).click();
  await expect(page.locator(".repeat-upcoming")).toContainText("1");
});

test("Review tab sends move-down ghost when Upcoming is collapsed with no fly pill or pulse", async ({ page }) => {
  const due = defaultDueItem;
  const upSoon = {
    ...defaultDueItem,
    phraseId: "p-up-1",
    text: "put off",
    problematic: true,
    nextDays: { again: 1, hard: 3, good: 6, easy: 10 },
    practice: { ...defaultDueItem.practice, lastRating: "hard", lastErrorContext: "wrong prep", nextReviewAt: "2026-12-24T12:00:00.000Z" },
  };
  const board = makeBoard({ dueToday: [due], problematic: [upSoon], upcoming: [] });

  await stubCatalog(page);
  await page.route("**/api/session", (route) => route.fulfill({
    json: { user: { id: "u1", email: "user@example.org", name: "User" } },
  }));
  await page.route("**/api/phrases", (route) => route.fulfill({
    json: { user: { id: "u1", email: "user@example.org", name: "User" }, phrases: [] },
  }));
  await page.route(/^https?:\/\/[^/]+\/api\/practice-memory(?:\?.*)?$/, async (route) => {
    if (route.request().method() === "GET") {
      await route.fulfill({ json: board });
      return;
    }
    await new Promise((resolve) => setTimeout(resolve, 300));
    await route.fulfill({
      json: {
        result: { ok: true, debounced: false, eventId: "e-new", practice: due.practice },
        board: makeBoard({
          dueToday: [],
          problematic: [upSoon],
          upcoming: [{ ...due, problematic: false, practice: { ...due.practice, nextReviewAt: "2026-12-25T12:00:00.000Z" } }],
        }),
      },
    });
  });

  await page.goto("/practice");
  await page.getByRole("tab", { name: /Review/ }).click();
  const dueCard = page.locator(".repeat-row[data-phrase-id='p-due']");
  await expect(dueCard.locator("a.repeat-row__play")).toHaveAttribute("href", /from=practice/);
  await dueCard.getByRole("button", { name: "Show translation" }).click();
  await dueCard.getByRole("button", { name: /Good/ }).click();
  await expect(page.locator(".practice-delete-ghost[data-kind='move-down']")).toHaveCount(1);
  await expect(page.locator(".practice-fly-pill")).toHaveCount(0);
  await expect(page.locator(".is-count-pulsing")).toHaveCount(0);
  await page.unrouteAll({ behavior: "ignoreErrors" });
});

test("Review tab re-sorts expanded Upcoming in place before POST finishes", async ({ page }) => {
  const due = defaultDueItem;
  const upSoon = {
    ...defaultDueItem,
    phraseId: "p-up-1",
    text: "put off",
    problematic: true,
    nextDays: { again: 1, hard: 3, good: 6, easy: 10 },
    practice: { ...defaultDueItem.practice, lastRating: "hard", lastErrorContext: "wrong prep", nextReviewAt: "2026-12-24T12:00:00.000Z" },
  };
  const upLater = {
    ...defaultDueItem,
    phraseId: "p-up-2",
    text: "figure out",
    problematic: false,
    nextDays: { again: 1, hard: 3, good: 5, easy: 9 },
    practice: { ...defaultDueItem.practice, lastRating: "good", lastErrorContext: "", nextReviewAt: "2026-12-28T12:00:00.000Z" },
  };
  const board = makeBoard({ dueToday: [due], problematic: [upSoon], upcoming: [upLater] });

  await stubCatalog(page);
  await page.route("**/api/session", (route) => route.fulfill({
    json: { user: { id: "u1", email: "user@example.org", name: "User" } },
  }));
  await page.route("**/api/phrases", (route) => route.fulfill({
    json: { user: { id: "u1", email: "user@example.org", name: "User" }, phrases: [] },
  }));
  await page.route(/^https?:\/\/[^/]+\/api\/practice-memory(?:\?.*)?$/, async (route) => {
    if (route.request().method() === "GET") {
      await route.fulfill({ json: board });
      return;
    }
    await new Promise((resolve) => setTimeout(resolve, 300));
    await route.fulfill({
      json: {
        result: { ok: true, debounced: false, eventId: "e-new", practice: upSoon.practice },
        board: makeBoard({
          dueToday: [due],
          problematic: [{ ...upSoon, practice: { ...upSoon.practice, nextReviewAt: "2027-01-01T12:00:00.000Z" } }],
          upcoming: [upLater],
        }),
      },
    });
  });

  await page.goto("/practice");
  await page.getByRole("tab", { name: /Review/ }).click();
  await page.locator(".repeat-upcoming").getByRole("button", { name: /^Upcoming/ }).click();
  const upCard = page.locator(".repeat-row[data-phrase-id='p-up-1']");
  await upCard.getByRole("button", { name: "Show translation" }).click();
  await upCard.getByRole("button", { name: /Easy/ }).click();
  const order = await page.locator(".repeat-upcoming .repeat-row").evaluateAll(
    (els) => els.map((el) => el.getAttribute("data-phrase-id")),
  );
  expect(order).toEqual(["p-up-2", "p-up-1"]);
  await expect(page.locator(".practice-delete-ghost")).toHaveCount(0);
  await expect(page.locator(".practice-fly-pill")).toHaveCount(0);
  await page.unrouteAll({ behavior: "ignoreErrors" });
});

test.describe("Europe/Zagreb calendar-day labels", () => {
  test.use({ timezoneId: "Europe/Zagreb" });

  test("renders Today in History for later-today card, Tomorrow for late tomorrow, and calendar-day Last/toast labels", async ({ page }) => {
    const nowIso = "2026-12-22T10:00:00.000Z"; // 11:00 CET Dec 22
    const dueLater = {
      ...defaultDueItem,
      phraseId: "p-later",
      text: "later tonight",
      problematic: false,
      practice: {
        ...defaultDueItem.practice,
        lastPracticedAt: "2026-12-21T22:00:00.000Z", // 23:00 CET Dec 21 (~12h ago, previous local day)
        nextReviewAt: "2026-12-22T22:30:00.000Z", // 23:30 CET Dec 22 (later today)
        lastRating: "good",
        lastErrorContext: "",
      },
    };
    const tomorrowLate = {
      ...defaultDueItem,
      phraseId: "p-tomorrow",
      text: "tomorrow night",
      problematic: false,
      practice: {
        ...defaultDueItem.practice,
        lastPracticedAt: "2026-12-21T22:00:00.000Z",
        nextReviewAt: "2026-12-23T22:30:00.000Z", // 23:30 CET Dec 23 (~36.5h away, still tomorrow)
        lastRating: "good",
        lastErrorContext: "",
      },
    };
    let board = {
      evaluatedAt: nowIso,
      unpracticed: [],
      dueToday: [dueLater],
      problematic: [],
      upcoming: [tomorrowLate],
    };
    const seenGetTz: string[] = [];
    const seenPostTz: Array<string | undefined> = [];

    await stubCatalog(page);
    await page.route("**/api/session", (route) => route.fulfill({
      json: { user: { id: "u1", email: "user@example.org", name: "User" } },
    }));
    await page.route("**/api/phrases", (route) => route.fulfill({
      json: { user: { id: "u1", email: "user@example.org", name: "User" }, phrases: [] },
    }));
    await page.route(/^https?:\/\/[^/]+\/api\/practice-memory(?:\?.*)?$/, async (route) => {
      if (route.request().method() === "GET") {
        seenGetTz.push(new URL(route.request().url()).searchParams.get("timeZone") ?? "");
        await route.fulfill({ json: board });
        return;
      }
      const payload = route.request().postDataJSON() as { timeZone?: string };
      seenPostTz.push(payload.timeZone);
      const nextReviewAt = "2026-12-23T22:30:00.000Z";
      board = {
        evaluatedAt: nowIso,
        unpracticed: [],
        dueToday: [],
        problematic: [],
        upcoming: [tomorrowLate, { ...dueLater, practice: { ...dueLater.practice, nextReviewAt } }],
      };
      await route.fulfill({
        json: {
          result: { ok: true, debounced: false, eventId: "e-new", practice: { nextReviewAt } },
          board,
        },
      });
    });
    await page.route("**/api/practice-memory/history**", async (route) => {
      await route.fulfill({
        json: {
          ok: true,
          entries: [{ eventId: "e-1", rating: "good", errorContext: "", practicedAt: "2026-12-21T22:00:00.000Z" }],
          nextCursor: null,
          hasMore: false,
        },
      });
    });

    await page.goto("/practice");
    await page.getByRole("tab", { name: /Review/ }).click();
    const dueCard = page.locator(".repeat-row[data-phrase-id='p-later']");
    await dueCard.getByRole("button", { name: "History" }).click();
    const dialog = page.getByRole("dialog", { name: "Practice history" });
    await expect(dialog.getByText("Last: 1 d ago")).toBeVisible();
    await expect(dialog.getByText("Next: Today")).toBeVisible();
    await page.keyboard.press("Escape");

    await page.locator(".repeat-upcoming").getByRole("button", { name: /^Upcoming/ }).click();
    await expect(page.locator(".repeat-row[data-phrase-id='p-tomorrow'] .repeat-row__due")).toHaveText("Tomorrow");

    await dueCard.getByRole("button", { name: "Show translation" }).click();
    await dueCard.getByRole("button", { name: /Again/ }).click();
    await expect(page.getByText("Saved — next review tomorrow")).toBeVisible();
    expect(seenGetTz.every((tz) => tz === "Europe/Zagreb")).toBe(true);
    expect(seenPostTz).toEqual(["Europe/Zagreb"]);
  });
});
