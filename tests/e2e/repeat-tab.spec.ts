import { expect, test } from "@playwright/test";
import { stubCatalog } from "./helpers/catalog";

const evaluatedAt = "2026-12-22T12:00:00.000Z";

function makeBoard(overrides?: Partial<{ dueToday: object[]; problematic: object[]; upcoming: object[] }>) {
  return {
    evaluatedAt,
    unpracticedCount: 0,
    dueToday: overrides?.dueToday ?? [{
      phraseId: "p-due",
      text: "run into",
      sourceType: "custom",
      category: "learning",
      translation: "случайно встретить",
      context: "I ran into Alex yesterday.",
      problematic: true,
      practice: {
        practiceCount: 3,
        successCount: 1,
        failureCount: 2,
        ratings: { again: 2, hard: 0, good: 1, easy: 0 },
        lastRating: "again",
        lastErrorContext: "confused with run across",
        lastPracticedAt: "2026-12-20T12:00:00.000Z",
        nextReviewAt: "2026-12-21T12:00:00.000Z",
        retrievability: 0.72,
      },
    }],
    problematic: overrides?.problematic ?? [{
      phraseId: "p-prob",
      text: "put off",
      sourceType: "custom",
      category: "learning",
      translation: "откладывать",
      context: "Don't put it off.",
      problematic: true,
      practice: {
        practiceCount: 2,
        successCount: 1,
        failureCount: 1,
        ratings: { again: 1, hard: 1, good: 0, easy: 0 },
        lastRating: "hard",
        lastErrorContext: "forgot preposition",
        lastPracticedAt: "2026-12-22T10:00:00.000Z",
        nextReviewAt: "2026-12-25T10:00:00.000Z",
        retrievability: 0.98,
      },
    }],
    upcoming: overrides?.upcoming ?? [{
      phraseId: "p-up",
      text: "figure out",
      sourceType: "custom",
      category: "learned",
      translation: "разобраться",
      context: "",
      problematic: false,
      practice: {
        practiceCount: 1,
        successCount: 1,
        failureCount: 0,
        ratings: { again: 0, hard: 0, good: 0, easy: 1 },
        lastRating: "easy",
        lastErrorContext: "",
        lastPracticedAt: "2026-12-22T09:00:00.000Z",
        nextReviewAt: "2026-12-30T09:00:00.000Z",
        retrievability: 0.99,
      },
    }],
  };
}

test("guest Review tab invites sign-in cleanly", async ({ page }) => {
  await stubCatalog(page);
  await page.goto("/practice");
  await page.getByRole("tab", { name: /Review/ }).click();
  await expect(page.getByText("Sign in to track reviews")).toBeVisible();
});

test("signed-in Review tab shows sections, hides translations until revealed, rates, and deletes history", async ({ page }) => {
  let board = makeBoard();
  let historyEntries = [
    { eventId: "e-1", rating: "again", errorContext: "confused with run across", practicedAt: "2026-12-20T12:00:00.000Z" },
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
  await page.route("**/api/practice-memory", async (route) => {
    if (route.request().method() === "GET") {
      await route.fulfill({ json: board });
      return;
    }
    const payload = route.request().postDataJSON() as { phraseId: string; rating: string };
    expect(payload).toEqual({ phraseId: "p-due", rating: "good" });
    board = makeBoard({ dueToday: [] });
    await route.fulfill({
      json: {
        result: {
          ok: true,
          debounced: true,
          eventId: "e-1",
          previousEvent: { rating: "again", errorContext: "confused with run across" },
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
      const payload = route.request().postDataJSON() as { phraseId: string; eventId: string; rating: string; errorContext: string };
      expect(payload).toEqual({
        phraseId: "p-due",
        eventId: "e-1",
        rating: "again",
        errorContext: "confused with run across",
      });
      board = makeBoard();
      await route.fulfill({ json: { restored: true, phraseId: "p-due", eventId: "e-1", board } });
      return;
    }
    const payload = route.request().postDataJSON() as { phraseId: string; eventId: string };
    expect(payload).toEqual({ phraseId: "p-due", eventId: "e-1" });
    historyEntries = [];
    await route.fulfill({ json: { deleted: true, phraseId: "p-due", eventId: "e-1", practice: null, board } });
  });

  await page.goto("/practice");
  const reviewTab = page.getByRole("tab", { name: /Review/ });
  await expect(reviewTab).toContainText("1");
  await reviewTab.click();

  await expect(page.getByRole("heading", { name: "Due today" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Struggling" })).toBeHidden();
  await expect(page.getByRole("button", { name: "Open filters" })).toBeHidden();
  await expect(page.getByRole("button", { name: /Added/ })).toBeHidden();
  await expect(page.getByText("confused with run across")).toBeVisible();
  await expect(page.getByText("случайно встретить")).toBeHidden();
  await expect(page.locator(".repeat-row[data-phrase-id='p-due']").getByText("Struggling")).toBeVisible();

  // Upcoming is collapsed by default; Struggling filter auto-expands it and hides non-struggling items.
  const upcomingDetails = page.locator("details.repeat-upcoming");
  await expect(upcomingDetails).not.toHaveAttribute("open", "");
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
    await page.keyboard.press("Escape");
  };
  await assertPopoverInBounds("Explain How Review works");
  await assertPopoverInBounds("Explain Struggling");
  await page.getByRole("button", { name: /^Struggling/ }).click();
  await expect(upcomingDetails).toHaveAttribute("open", "");
  await expect(page.getByText("put off")).toBeVisible();
  await expect(page.getByText("figure out")).toBeHidden();
  await page.getByRole("button", { name: "All", exact: true }).click();
  await expect(upcomingDetails).not.toHaveAttribute("open", "");
  await upcomingDetails.locator("summary").click();
  await expect(page.getByText("figure out")).toBeVisible();

  // History dialog + delete rollback.
  const dueCard = page.locator(".repeat-row[data-phrase-id='p-due']");
  await dueCard.getByRole("button", { name: "History" }).click();
  const dialog = page.getByRole("dialog", { name: "Practice history" });
  await expect(dialog.getByText("confused with run across")).toBeVisible();
  await dialog.getByRole("button", { name: "Delete entry" }).click();
  await expect(dialog).toBeHidden();

  // Reveal translation, verify rating legend popover bounds, and rate Good.
  await dueCard.getByRole("button", { name: "Show translation" }).click();
  await expect(dueCard.getByText("случайно встретить")).toBeVisible();
  await assertPopoverInBounds("Explain Review");
  await dueCard.getByRole("button", { name: "Good" }).click();
  await expect(page.getByText("All caught up for today.")).toBeVisible();
  // Undo stays available even on a debounced session overwrite and restores the previous card.
  await page.getByRole("button", { name: "Undo" }).click();
  await expect(page.locator(".repeat-row[data-phrase-id='p-due']")).toBeVisible();

  // Ensure no horizontal overflow at current viewport (desktop and mobile projects).
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth);
  expect(overflow).toBe(true);
});
