import { expect, test, type Locator, type Page } from "@playwright/test";
import { chatDetail, chatMessage, mockAuthenticatedChat } from "./helpers/chat";

test.use({ serviceWorkers: "block" });

async function openComposer(page: Page) {
  await mockAuthenticatedChat(page, () => chatDetail([]), true);
  await page.goto("/chat?chat=chat-1");
  const field = page.locator(".ai-chat-composer textarea");
  await expect(field).toBeEditable();
  await expect(page.locator(".ai-chat-composer-actions button")).toHaveCount(2);
  return field;
}

function overflow(field: Locator) {
  return field.evaluate(el => el.scrollHeight - el.clientHeight);
}

test("the placeholder and a pasted phrase fit before the next keystroke", async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 740 });
  await page.addInitScript(() => localStorage.setItem("unmumble:interface-language", "ru"));
  const field = await openComposer(page);
  await expect.poll(() => overflow(field)).toBe(0);
  await field.fill("Can you help me practice this phrase in a conversation today?");
  await expect(page.locator(".ai-chat-composer-expand")).toBeVisible();
  await expect.poll(() => overflow(field)).toBe(0);
});

test("expanding a draft preserves the text and heading typography", async ({ page }) => {
  const field = await openComposer(page);
  await field.fill("First line\nSecond line");
  const typography = (input: Locator) => input.evaluate(el => {
    const { fontFamily, fontSize, fontWeight, lineHeight } = getComputedStyle(el);
    return { fontFamily, fontSize, fontWeight, lineHeight };
  });
  const compact = await typography(field);
  const heading = await typography(page.locator(".ai-chat-conversation-header h2"));
  await page.locator(".ai-chat-composer-expand").click();
  const dialog = page.getByRole("dialog");
  expect(await typography(dialog.locator("textarea"))).toEqual(compact);
  expect(await typography(dialog.getByRole("heading"))).toEqual(heading);
});

test("a draft reflows on resize and when returning from the expanded editor", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 800 });
  const field = await openComposer(page);
  const phrase = "Can you help me practice this phrase today? Please give me an example.";
  await field.fill(phrase);
  const expand = page.locator(".ai-chat-composer-expand");
  await expect(expand).toBeHidden();
  await page.setViewportSize({ width: 320, height: 680 });
  await expect(expand).toBeVisible();
  await expect.poll(() => overflow(field)).toBe(0);
  await expand.click();
  const editor = page.getByRole("dialog").locator("textarea");
  await expect(editor).toBeFocused();
  await editor.fill(phrase + " Thanks!");
  await editor.press("Escape");
  await expect(field).toBeFocused();
  await expect(field).toHaveValue(phrase + " Thanks!");
  await expect.poll(() => overflow(field)).toBe(0);
  await page.setViewportSize({ width: 1440, height: 800 });
  await expect(expand).toBeHidden();
});

test("the composer grows for several lines, scrolls long drafts and shrinks again", async ({ page, isMobile }) => {
  const field = await openComposer(page);
  const initial = await field.evaluate(el => el.clientHeight);
  const lines = "one\ntwo\nthree\nfour\nfive\nsix";
  await field.fill(isMobile ? lines : lines + "\nseven\neight");
  await expect.poll(() => overflow(field)).toBe(0);
  await field.fill((lines + "\n").repeat(10));
  await expect.poll(() => overflow(field)).toBeGreaterThan(0);
  await expect(field).toHaveCSS("overflow-y", "auto");
  await expect(page.locator(".ai-chat-send")).toBeInViewport({ ratio: 1 });
  await field.fill("Hi");
  await expect.poll(() => field.evaluate(el => el.clientHeight)).toBe(initial);
  await expect(page.locator(".ai-chat-composer-expand")).toBeHidden();
});

test("growing the draft keeps the latest message in view unless the reader scrolled up", async ({ page }) => {
  const messages = Array.from({ length: 20 }, (_, sequence) => chatMessage({
    id: String(sequence), clientMessageId: "c" + sequence, sequence: sequence + 1,
    role: "user", status: "complete", content: "Question " + sequence,
  }));
  await mockAuthenticatedChat(page, () => chatDetail(messages));
  await page.goto("/chat?chat=chat-1");
  const field = page.locator(".ai-chat-composer textarea");
  const log = page.getByRole("log");
  const latest = log.getByRole("article").last();
  await expect(latest).toBeInViewport({ ratio: 1 });
  await field.fill("one\ntwo\nthree\nfour\nfive\nsix");
  await expect(latest).toBeInViewport({ ratio: 1 });
  await log.evaluate(el => { el.scrollTop = 0; });
  await expect(page.locator(".ai-chat-jump-latest")).toBeVisible();
  await field.fill("shorter");
  await expect(log.getByRole("article").first()).toBeInViewport({ ratio: 1 });
});

test("both editors stay above an overlay keyboard as the browser pans", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 800 });
  const field = await openComposer(page);
  await field.fill("one\ntwo\nthree\nfour\nfive\nsix\nseven\neight\nnine");
  const distanceToEnd = () => field.evaluate(el => el.scrollHeight - el.clientHeight - el.scrollTop);
  await expect.poll(distanceToEnd).toBeLessThan(1);
  // Mobile browsers can shrink only the visual viewport, leaving the layout at 800px.
  await page.evaluate(() => {
    const viewport = window.visualViewport!;
    Object.defineProperty(viewport, "height", { value: 460 });
    viewport.dispatchEvent(new Event("resize"));
  });
  const bottom = (control: Locator) => control.evaluate(el => el.getBoundingClientRect().bottom);
  const send = page.locator(".ai-chat-send");
  await expect.poll(() => bottom(send)).toBeLessThanOrEqual(460);
  await expect.poll(distanceToEnd).toBeLessThan(1);
  await page.locator(".ai-chat-composer-expand").click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.locator("textarea")).toBeFocused();
  await page.evaluate(() => {
    const viewport = window.visualViewport!;
    Object.defineProperty(viewport, "offsetTop", { value: 100 });
    viewport.dispatchEvent(new Event("scroll"));
  });
  await expect.poll(() => dialog.evaluate(el => el.getBoundingClientRect().top)).toBe(100);
  await expect.poll(() => bottom(dialog.locator("footer"))).toBeLessThanOrEqual(560);
  await page.keyboard.press("Escape");
  await expect(field).toBeFocused();
  await expect.poll(() => bottom(send)).toBeLessThanOrEqual(560);
  await expect.poll(distanceToEnd).toBeLessThan(1);
});
