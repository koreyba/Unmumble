import { expect, test, type Page } from "@playwright/test";
import { stubCatalog } from "./helpers/catalog";

const storageKey = "unmumble-guest-library-v1";

async function openGuest(page: Page, count = 2) {
  await stubCatalog(page);
  await page.route("**/api/session", route => route.fulfill({ json: { user: null } }));
  await page.addInitScript(({ key, count }) => {
    if (localStorage.getItem(key)) return;
    const customPhrases = Array.from({ length: count }, (_, i) => ({
      id: String(i), text: i ? "Other " + i : "sleep like a log", status: i ? "learnt" : "learning_now",
      translation: i ? "" : "спать как сурок", updatedAt: "2025-01-01T00:00:00Z",
    }));
    const savedExamples = [{ id: "clip", phraseId: "0", query: "sleep", provider: "youglish", externalId: "abc" }];
    localStorage.setItem(key, JSON.stringify({ customPhrases, savedExamples }));
  }, { key: storageKey, count });
  await page.goto("/practice");
  await expect(page.locator(".phrase-row__text").first()).toHaveText("sleep like a log");
}

async function swipe(page: Page, touch: boolean, dx: number, label?: string, cancel = false) {
  const row = page.locator(".phrase-row--practice").first();
  const box = (await row.boundingBox())!;
  const start = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
  const end = { x: start.x + dx, y: start.y + 3 };
  const session = touch ? await page.context().newCDPSession(page) : null;
  if (session) {
    await session.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [start] });
    await session.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [end] });
  } else {
    await page.mouse.move(start.x, start.y);
    await page.mouse.down();
    await page.mouse.move(end.x, end.y, { steps: 4 });
  }
  const preview = row.locator(".phrase-row__swipe");
  if (label) {
    await expect(preview).toHaveAttribute("data-ready", "true");
    await expect(preview.getByText(label)).toBeVisible();
  } else {
    await expect(row.locator('[data-ready="true"]')).toHaveCount(0);
  }
  if (session) {
    await session.send("Input.dispatchTouchEvent", { type: cancel ? "touchCancel" : "touchEnd", touchPoints: [] });
    await session.detach();
  } else {
    if (cancel) await page.keyboard.press("Escape");
    await page.mouse.up();
  }
  await expect(preview).toHaveCount(0);
  await expect(page.getByRole("dialog")).toHaveCount(0);
}

test("swipes move one tab at a time, keeping tap, cancellation and the first boundary safe", async ({ page, isMobile }) => {
  await openGuest(page);
  const words = page.locator(".phrase-row--practice .phrase-row__text");
  const learning = page.getByRole("tab", { name: /Learning Now/ });
  await swipe(page, isMobile, 42);
  await swipe(page, isMobile, 140, "Learned", true);
  await expect(words).toHaveCount(1);
  if (isMobile) await words.tap();
  else await words.click();
  await expect(page.getByRole("dialog")).toBeVisible();
  await page.keyboard.press("Escape");
  await swipe(page, isMobile, -140, "To Learn");
  await expect(learning).toHaveAttribute("aria-selected", "true");
  await page.getByRole("tab", { name: /To Learn/ }).click();
  await swipe(page, isMobile, -140);
  await expect(words).toHaveText("sleep like a log");
  await swipe(page, isMobile, 140, "Learning Now");
  await learning.click();
  await swipe(page, isMobile, 140, "Learned");
  await page.getByRole("tab", { name: /Learned/ }).click();
  await page.reload();
  await expect(words).toHaveText(["sleep like a log", "Other 1"]);
  await swipe(page, isMobile, -140, "Learning Now");
  await expect(words).toHaveText("Other 1");
  await learning.click();
  await expect(words).toHaveText("sleep like a log");
});

test("Learned requires a longer swipe and Undo preserves translations and saved examples", async ({ page, isMobile }) => {
  await openGuest(page);
  const words = page.locator(".phrase-row--practice .phrase-row__text");
  const undo = page.getByRole("button", { name: "Undo" });
  const state = () => page.evaluate(key => JSON.parse(localStorage.getItem(key)!), storageKey);
  await swipe(page, isMobile, 140, "Learned");
  await page.getByRole("tab", { name: /Learned/ }).click();
  const before = await state();
  await swipe(page, isMobile, 90);
  await swipe(page, isMobile, 140, "Delete", true);
  await expect(undo).toHaveCount(0);
  await expect(words).toHaveCount(2);
  await swipe(page, isMobile, 140, "Delete");
  await expect(words).toHaveCount(1);
  await swipe(page, isMobile, 140, "Delete");
  await expect(words).toHaveCount(0);
  await expect(page.locator(".practice-undo")).toContainText("2 entries");
  await expect(page.locator(".practice-undo .ui-notice__body > span")).toHaveCSS("animation-duration", "3s");
  if (isMobile) await undo.tap();
  else await undo.click();
  await expect(words).toHaveText(["sleep like a log", "Other 1"]);
  await expect(page.locator(".phrase-row__ipa").first()).toHaveText("спать как сурок");
  expect(await state()).toEqual(before);
  await swipe(page, isMobile, 140, "Delete");
  await expect(undo).toBeVisible();
  await expect(undo).toBeHidden({ timeout: 5000 });
  await page.reload();
  await expect(words).toHaveText("Other 1");
  expect((await state()).savedExamples).toEqual([]);
});

test("account deletes wait for Undo, then persist or restore a failed swipe", async ({ page, isMobile }) => {
  const user = { id: "learner", email: "practice@example.com", name: "Learner" };
  const phrase = { id: "word", text: "saved word", status: "learnt", sourceType: "custom", translation: "слово" };
  const deletes: string[] = [];
  let firstDeleteAt = 0;
  await page.route("**/api/session", route => route.fulfill({ json: { user } }));
  await page.route("**/api/phrases*", route => {
    const req = route.request();
    if (req.method() === "GET") return route.fulfill({ json: { user, phrases: [phrase] } });
    if (!firstDeleteAt) firstDeleteAt = Date.now();
    deletes.push(req.method() + " " + new URL(req.url()).searchParams.get("id"));
    if (deletes.length === 1) return route.fulfill({ status: 500, json: { error: "Delete failed" } });
    return route.fulfill({ json: { ok: true } });
  });
  await page.goto("/practice");
  await page.getByRole("tab", { name: /Learned/ }).click();
  const word = page.locator(".phrase-row--practice .phrase-row__text");
  const undo = page.getByRole("button", { name: "Undo" });
  await expect(word).toHaveText("saved word");
  await swipe(page, isMobile, 140, "Delete");
  await undo.click();
  await expect(word).toHaveText("saved word");
  const started = Date.now();
  await swipe(page, isMobile, 140, "Delete");
  await expect(word).toHaveCount(0);
  await expect(undo).toBeVisible();
  expect(deletes).toEqual([]);
  await expect(page.getByRole("alert")).toContainText("Delete failed");
  expect(firstDeleteAt - started).toBeGreaterThanOrEqual(3000);
  await expect(word).toHaveText("saved word");
  await swipe(page, isMobile, 140, "Delete");
  await expect.poll(() => deletes).toEqual(["DELETE word", "DELETE word"]);
  await expect(word).toHaveCount(0);
  await expect(undo).toHaveCount(0);
});

test("touch scrolling over regular rows does not drag or remove them", async ({ page, isMobile }) => {
  test.skip(!isMobile, "Touch scrolling");
  await openGuest(page, 62);
  await page.getByRole("tab", { name: /Learned/ }).click();
  const row = page.locator(".phrase-row--practice").nth(4);
  await expect(row).toBeInViewport();
  const box = (await row.boundingBox())!;
  const session = await page.context().newCDPSession(page);
  for (const dy of [0, 40, 100, 200]) {
    const touchPoints = [{ x: box.x + box.width / 2 + dy / 6, y: box.y + 30 - dy }];
    await session.send("Input.dispatchTouchEvent", { type: dy ? "touchMove" : "touchStart", touchPoints });
  }
  await session.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  await session.detach();
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBeGreaterThan(50);
  await expect(page.getByRole("tab", { selected: true })).toContainText("61");
  await expect(page.locator(".phrase-row__swipe, .practice-undo")).toHaveCount(0);
});
