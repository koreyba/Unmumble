import { expect, test, type Locator, type Page } from "@playwright/test";
import { stubCatalog } from "./helpers/catalog";

async function center(locator: Locator) {
  await expect(locator).toBeInViewport();
  const box = (await locator.boundingBox())!;
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
}

async function drag(page: Page, touch: boolean, text: string, destination: Locator, cancel = false) {
  const row = page.locator(".phrase-row--practice").filter({ hasText: text });
  const start = await center(row.locator(touch ? ".phrase-row__grip" : ".phrase-row__text"));
  const end = await center(destination);
  const preview = page.locator(".practice-drag-preview");
  if (touch) {
    const session = await page.context().newCDPSession(page);
    await session.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [start] });
    await session.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [end] });
    await expect(preview).toHaveText(text);
    await session.send("Input.dispatchTouchEvent", { type: cancel ? "touchCancel" : "touchEnd", touchPoints: [] });
    await session.detach();
  } else {
    await page.mouse.move(start.x, start.y);
    await page.mouse.down();
    await page.mouse.move(end.x, end.y, { steps: 6 });
    await expect(preview).toHaveText(text);
    if (cancel) await page.keyboard.press("Escape");
    await page.mouse.up();
  }
  await expect(preview).toBeHidden();
  await expect(page.getByRole("dialog")).toHaveCount(0);
}

test("new and dragged phrases lead the destination queue across reloads", async ({ page, isMobile }) => {
  await stubCatalog(page);
  await page.route("**/api/session", route => route.fulfill({ json: { user: null } }));
  await page.goto("/practice");
  await page.getByRole("link", { name: "Browse Library" }).waitFor();
  const search = page.getByRole("searchbox");
  const toLearn = page.getByRole("tab", { name: /To Learn/ });
  const learning = page.getByRole("tab", { name: /Learning Now/ });
  const learned = page.getByRole("tab", { name: /Learned/ });
  const words = page.locator(".phrase-row__text");
  for (const phrase of ["old phrase", "new phrase", "tell him"]) {
    await search.fill(phrase);
    await search.press("Enter");
    await expect(words.first()).toHaveText(phrase);
  }
  await drag(page, isMobile, "old phrase", learning);
  await expect(toLearn).toHaveAttribute("aria-selected", "true");
  await expect(words).toHaveText(["tell him", "new phrase"]);
  await drag(page, isMobile, "tell him", learning);
  await learning.click();
  await expect(words).toHaveText(["tell him", "old phrase"]);
  await drag(page, isMobile, "old phrase", learned);
  await learned.click();
  await drag(page, isMobile, "old phrase", toLearn);
  await page.reload();
  await expect(learned).toHaveAttribute("aria-selected", "true");
  await expect(learned).toContainText("0");
  await learning.click();
  await expect(words).toHaveText(["tell him"]);
  await toLearn.click();
  await expect(words).toHaveText(["old phrase", "new phrase"]);
  await learning.click();
  await drag(page, isMobile, "tell him", toLearn);
  await page.reload();
  await expect(learning).toHaveAttribute("aria-selected", "true");
  await expect(learning).toContainText("0");
  await toLearn.click();
  await expect(words).toHaveText(["tell him", "old phrase", "new phrase"]);
});

test("an account move puts an older phrase first and the menu can send it back", async ({ page, isMobile }) => {
  const user = { id: "learner", email: "practice@example.com", name: "Learner" };
  const phrases = ["earlier", "later"].map((text, index) => ({
    id: text, text, status: index ? "to_learn" : "learning_now", sourceType: "custom",
    created_at: `2025-01-0${index + 1}T00:00:00Z`, updated_at: `2025-01-0${index + 1}T00:00:00Z`,
    translation: "", pattern: "", ipa: "", context: "", analysis: null,
  }));
  await page.route("**/api/session", route => route.fulfill({ json: { user } }));
  await page.route("**/api/phrases", route => {
    if (route.request().method() === "GET") return route.fulfill({ json: { user, phrases } });
    const { id, status } = route.request().postDataJSON();
    const phrase = phrases.find(item => item.id === id)!;
    phrase.status = status;
    phrase.updated_at = new Date().toISOString();
    return route.fulfill({ json: { status, updated_at: phrase.updated_at } });
  });
  await page.goto("/practice");
  await page.locator(".phrase-row--practice").waitFor();
  const toLearn = page.getByRole("tab", { name: /To Learn/ });
  const words = page.locator(".phrase-row__text");
  await drag(page, isMobile, "earlier", toLearn);
  await toLearn.click();
  await expect(words).toHaveText(["earlier", "later"]);
  await expect(page.getByRole("button", { name: "Options" }).first()).toBeEnabled();
  await page.reload();
  await expect(words).toHaveText(["earlier", "later"]);
  await page.getByRole("button", { name: "Options" }).first().click();
  await page.getByRole("button", { name: "Move to Learning Now" }).click();
  await expect(words).toHaveText(["later"]);
  await page.getByRole("tab", { name: /Learning Now/ }).click();
  await page.getByRole("button", { name: "Options" }).click();
  await page.getByRole("button", { name: /Move to .*To Learn/ }).click();
  await toLearn.click();
  await expect(words).toHaveText(["earlier", "later"]);
});

test("a scrolled account list only saves valid drops and rolls back a failed save", async ({ page, isMobile }) => {
  const user = { id: "learner", email: "practice@example.com", name: "Learner" };
  const phrases = Array.from({ length: 60 }, (_, index) => ({
    id: String(index), text: `Item ${index}`, status: "learning_now", sourceType: "custom",
    translation: "", pattern: "", ipa: "", context: "", analysis: null,
  }));
  const moves: unknown[] = [];
  let release!: () => void;
  const pending = new Promise<void>(resolve => { release = resolve; });
  await page.route("**/api/session", route => route.fulfill({ json: { user } }));
  await page.route("**/api/phrases", async route => {
    if (route.request().method() === "GET") return route.fulfill({ json: { user, phrases } });
    moves.push(route.request().postDataJSON());
    await pending;
    await route.fulfill({ status: 500, json: { error: "Save failed" } });
  });
  await page.goto("/practice");
  await page.locator(".practice-virtual-list").waitFor();
  await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
  const word = page.getByText("Item 57", { exact: true });
  await expect(word).toBeInViewport();
  const learning = page.getByRole("tab", { name: /Learning Now/ });
  const learned = page.getByRole("tab", { name: /Learned/ });
  await drag(page, isMobile, "Item 57", learning);
  await drag(page, isMobile, "Item 57", page.getByText("Item 58", { exact: true }));
  await drag(page, isMobile, "Item 57", learned, true);
  await expect(word).toBeInViewport();
  expect(moves).toEqual([]);
  await drag(page, isMobile, "Item 57", learned);
  await expect(word).toHaveCount(0);
  await expect(learned).toContainText("1");
  await expect.poll(() => moves).toEqual([{ id: "57", status: "learnt" }]);
  release();
  await expect(page.getByRole("alert")).toContainText("Save failed");
  await expect(word).toBeInViewport();
  await expect(learned).toContainText("0");
});

test("touch long-press anywhere on a card lifts and drags it without using the grip handle", async ({ page, isMobile }) => {
  test.skip(!isMobile, "Touch long-press drag");
  await stubCatalog(page);
  await page.route("**/api/session", route => route.fulfill({ json: { user: null } }));
  await page.goto("/practice");
  await page.getByRole("link", { name: "Browse Library" }).waitFor();
  const search = page.getByRole("searchbox");
  for (const phrase of ["first card", "second card", "third card"]) {
    await search.fill(phrase);
    await search.press("Enter");
  }
  const words = page.locator(".phrase-row--practice .phrase-row__text");
  await expect(words).toHaveText(["third card", "second card", "first card"]);

  // Ensure the page is scrollable so we verify long-press drag beats native vertical scroll.
  await page.evaluate(() => { document.body.style.minHeight = "2200px"; });
  await page.evaluate(() => window.scrollTo(0, 60));
  const scrollBefore = await page.evaluate(() => window.scrollY);

  const row = page.locator(".phrase-row--practice").filter({ hasText: "third card" });
  const start = await center(row.locator(".phrase-row__text"));
  const targetRow = page.locator(".phrase-row--practice").filter({ hasText: "first card" });
  const targetBox = (await targetRow.boundingBox())!;
  const end = { x: targetBox.x + targetBox.width / 2, y: targetBox.y + targetBox.height * 0.8 };
  const preview = page.locator(".practice-drag-preview");

  const session = await page.context().newCDPSession(page);
  await session.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [start] });
  await page.waitForTimeout(280);
  await expect(preview).toHaveText("third card");
  for (const ratio of [0.2, 0.5, 0.8, 1]) {
    await session.send("Input.dispatchTouchEvent", {
      type: "touchMove",
      touchPoints: [{ x: start.x + (end.x - start.x) * ratio, y: start.y + (end.y - start.y) * ratio }],
    });
  }
  await expect(preview).toHaveText("third card");
  await session.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  await session.detach();

  await expect(preview).toBeHidden();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  expect(await page.evaluate(() => window.scrollY)).toBe(scrollBefore);
  await expect(words).toHaveText(["second card", "first card", "third card"]);

  // Long-press on card body also drags cleanly onto another tab.
  const learning = page.getByRole("tab", { name: /Learning Now/ });
  const cardStart = await center(page.locator(".phrase-row--practice").filter({ hasText: "second card" }).locator(".phrase-row__text"));
  const tabEnd = await center(learning);
  const tabSession = await page.context().newCDPSession(page);
  await tabSession.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [cardStart] });
  await page.waitForTimeout(280);
  await expect(preview).toHaveText("second card");
  for (const ratio of [0.3, 0.7, 1]) {
    await tabSession.send("Input.dispatchTouchEvent", {
      type: "touchMove",
      touchPoints: [{ x: cardStart.x + (tabEnd.x - cardStart.x) * ratio, y: cardStart.y + (tabEnd.y - cardStart.y) * ratio }],
    });
  }
  await tabSession.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  await tabSession.detach();

  await expect(preview).toBeHidden();
  await expect(words).toHaveText(["first card", "third card"]);
  await expect(learning).toContainText("1");
});

test("dragging a collapsed or expanded example reorders its phrase without toggling the example", async ({ page, isMobile }) => {
  await stubCatalog(page);
  await page.route("**/api/session", route => route.fulfill({ json: { user: null } }));
  await page.addInitScript(() => {
    localStorage.setItem("unmumble-guest-library-v1", JSON.stringify({
      customPhrases: [
        { id: "a", text: "other", status: "learning_now", updatedAt: "2025-01-02T10:00:00Z" },
        {
          id: "b", text: "make up your mind", translation: "принять решение", status: "learning_now",
          context: "You don’t have to make up your mind about moving to Paris until the end of the month, so take a few more days to think it over.",
          updatedAt: "2025-01-01T10:00:00Z",
        },
      ],
    }));
  });
  await page.goto("/practice");
  const words = page.locator(".phrase-row__text");
  const example = page.locator(".phrase-row__context button");
  const other = page.locator(".phrase-row--practice").filter({ hasText: "other" });
  await expect(words).toHaveText(["other", "make up your mind"]);
  for (const expanded of [false, true]) {
    if (expanded) await example.click();
    await expect(example).toHaveAttribute("aria-expanded", String(expanded));
    const start = await center(example.locator("mark"));
    const box = (await other.boundingBox())!;
    const end = { x: start.x, y: box.y + (expanded ? box.height - 8 : 8) };
    const touch = isMobile ? await page.context().newCDPSession(page) : null;
    if (touch) {
      await touch.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [start] });
      await expect(page.locator(".practice-drag-preview")).toHaveText("make up your mind");
      await touch.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [end] });
    } else {
      await page.mouse.move(start.x, start.y);
      await page.mouse.down();
      await page.mouse.move(end.x, end.y, { steps: 6 });
    }
    await expect(other).toHaveAttribute("data-drop-position", expanded ? "after" : "before");
    if (touch) {
      await touch.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
      await touch.detach();
    } else await page.mouse.up();
    await expect(words).toHaveText(expanded ? ["other", "make up your mind"] : ["make up your mind", "other"]);
    await expect(example).toHaveAttribute("aria-expanded", String(expanded));
  }
  await example.click();
  await expect(example).toHaveAttribute("aria-expanded", "false");
});

test("the frame around a tab leaves the same room on both sides while a phrase is dragged", async ({ page, isMobile }) => {
  await stubCatalog(page);
  await page.route("**/api/session", route => route.fulfill({ json: { user: null } }));
  await page.goto("/practice");
  await page.getByRole("link", { name: "Browse Library" }).waitFor();
  const search = page.getByRole("searchbox");
  await search.fill("tell him");
  await search.press("Enter");
  const row = page.locator(".phrase-row--practice").filter({ hasText: "tell him" });
  const start = await center(row.locator(isMobile ? ".phrase-row__grip" : ".phrase-row__text"));
  const end = await center(page.getByRole("tab", { name: /Learned/ }));
  if (isMobile) {
    const session = await page.context().newCDPSession(page);
    await session.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [start] });
    await session.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [end] });
  } else {
    await page.mouse.move(start.x, start.y);
    await page.mouse.down();
    await page.mouse.move(end.x, end.y, { steps: 6 });
  }
  await expect(page.locator(".practice-drag-preview")).toHaveText("tell him");

  const frames = await page.locator("[data-practice-tab]").evaluateAll(tabs => tabs.map((tab) => {
    const { left, right, borderStyle } = getComputedStyle(tab, "::before");
    const box = tab.getBoundingClientRect();
    return { left, right, drawn: borderStyle !== "none", from: box.left + parseFloat(left), to: box.right - parseFloat(right) };
  }));
  expect(frames).toHaveLength(3);
  expect(frames.filter(frame => frame.drawn).length).toBeGreaterThanOrEqual(2);
  for (const [index, frame] of frames.entries()) {
    expect(frame).toMatchObject({ left: "-8px", right: "-8px" });
    // Neighboring frames and the edge of the screen never cut into a frame.
    expect(frame.from).toBeGreaterThanOrEqual(index ? frames[index - 1].to : 0);
  }
});
