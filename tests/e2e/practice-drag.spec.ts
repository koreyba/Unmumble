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
  await drag(page, isMobile, "Item 57", page.getByRole("button", { name: "Feedback" }));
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
