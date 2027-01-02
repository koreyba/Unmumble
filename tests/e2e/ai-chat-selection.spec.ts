import { expect, test, type Page } from "@playwright/test";
import { chatDetail, chatMessage, mockAuthenticatedChat } from "./helpers/chat";

async function openMessage(page: Page, role: "user" | "assistant", content: string) {
  const detail = chatDetail([chatMessage({
    id: "m1", role, sequence: 1, content, status: "complete", clientMessageId: "turn",
  })]);
  await mockAuthenticatedChat(page, () => detail);
  await page.goto("/chat?chat=chat-1");
  await expect(page.locator(".interactive-english-text")).toBeVisible();
}

async function moveToWord(page: Page, word: string, fraction = 0.5) {
  const box = (await page.getByRole("button", { name: `Actions for word ${word}`, exact: true }).boundingBox())!;
  await page.mouse.move(box.x + box.width * fraction, box.y + box.height / 2, { steps: 4 });
}

test("dragging across Markdown keeps whole words selected when reversing direction and opening actions", async ({ page }) => {
  await openMessage(page, "assistant", "Try **don’t** skip healthy *well-being* today.");
  const selected = () => page.evaluate(() => getSelection()?.toString());
  const preview = page.locator(".ai-chat-selection-actions blockquote");
  await moveToWord(page, "healthy");
  await page.mouse.down();
  await moveToWord(page, "healthy", 0.75);
  expect(await selected()).toBe("healthy");
  await moveToWord(page, "well-being");
  expect(await selected()).toBe("healthy well-being");
  await moveToWord(page, "don’t");
  expect(await selected()).toBe("don’t skip healthy");
  await expect(preview).toBeHidden();
  await page.mouse.up();
  await expect(preview).toHaveText("don’t skip healthy");
  expect(await selected()).toBe("don’t skip healthy");

  await page.getByRole("button", { name: "Actions for word skip" }).click();
  await expect(preview).toHaveText("skip");
  expect(await selected()).toBe("");
  await expect(page.getByRole("button", { name: "Actions for word skip" })).toHaveAttribute("aria-expanded", "true");
  await page.keyboard.press("Escape");
  await expect(page.getByRole("toolbar")).toHaveCount(0);
});

test("a short drag inside a word in a user message keeps that entire word selected", async ({ page }) => {
  await openMessage(page, "user", "Повтори re-enter, пожалуйста.");
  await moveToWord(page, "re-enter");
  await page.mouse.down();
  await moveToWord(page, "re-enter", 0.25);
  await page.mouse.up();
  await expect(page.locator(".ai-chat-selection-actions blockquote")).toHaveText("re-enter");
  expect(await page.evaluate(() => getSelection()?.toString())).toBe("re-enter");
  await page.getByRole("button", { name: "Clear selection" }).click();
  await expect(page.getByRole("toolbar")).toHaveCount(0);
  expect(await page.evaluate(() => getSelection()?.toString())).toBe("");
});

test("the trainer toolbar translates, saves and opens the same visible phrase in video practice", async ({ page }) => {
  const requests: unknown[] = [];
  await page.route("**/api/translate", route => {
    requests.push(route.request().postDataJSON());
    return route.fulfill({ json: { translation: "проверить" } });
  });
  await page.route("**/api/phrases", route => {
    if (route.request().method() === "GET") return route.fulfill({ json: { phrases: [], examples: [] } });
    requests.push(route.request().postDataJSON());
    return route.fulfill({ json: { status: "to_learn" } });
  });
  await page.route("https://youglish.com/**", route => route.fulfill({ contentType: "application/javascript", body: "" }));
  await openMessage(page, "assistant", "Please **check** & *verify* it.");
  await moveToWord(page, "check");
  await page.mouse.down();
  await moveToWord(page, "verify");
  await page.mouse.up();
  const actions = page.getByRole("toolbar").locator(".ui-selection-actions");
  await expect(actions).toBeVisible();
  const labels = await actions.getByRole("button").allTextContents();
  await actions.getByRole("button", { name: "Translate" }).click();
  await expect(page.locator(".ai-chat-selection-translation")).toContainText("проверить");
  await actions.getByRole("button", { name: "To Learn" }).click();
  await expect(page.locator(".ai-chat-selection-status")).toBeVisible();
  const payload = { text: "check & verify", context: "Please check & verify it." };
  expect(requests).toEqual([payload, { ...payload, translation: "проверить" }]);
  await actions.getByRole("button", { name: "Listen" }).click();
  await expect(page).toHaveURL("/trainer?phrase=check%20%26%20verify&play=1&study=en");
  await expect(page.locator("#viewerPhrase")).toHaveText("check & verify");
  await expect(page.locator("#selectionActions button")).toHaveText(labels);
});

test("the compact toolbar stays clear of the composer on a narrow phone", async ({ page, isMobile }) => {
  await page.setViewportSize({ width: 320, height: 680 });
  await openMessage(page, "assistant", "Can you help me today?");
  const word = page.getByRole("button", { name: "Actions for word help" });
  if (isMobile) await word.tap();
  else await word.click();
  const toolbar = page.getByRole("toolbar");
  await expect(toolbar).toBeInViewport({ ratio: 1 });
  const panel = (await toolbar.boundingBox())!;
  const composer = (await page.locator(".ai-chat-composer").boundingBox())!;
  expect(panel.y + panel.height).toBeLessThanOrEqual(composer.y);
  const region = (await page.locator(".ai-chat-composer-region").boundingBox())!;
  expect(Math.abs(region.y - (panel.y + panel.height))).toBeLessThan(4);
  await expect(toolbar.getByRole("button", { name: "Clear selection" })).toBeInViewport({ ratio: 1 });
});

test("resizing a chat at the bottom keeps a selected word above the docked toolbar", async ({ page, isMobile }) => {
  await page.setViewportSize({ width: 375, height: 800 });
  await openMessage(page, "user", "Before\n".repeat(30) + "Target" + "\nAfter".repeat(14));
  const word = page.getByRole("button", { name: "Actions for word Target" });
  await expect(word).toBeInViewport({ ratio: 1 });
  if (isMobile) await word.tap();
  else await word.click();
  const toolbar = page.getByRole("toolbar");
  await expect(toolbar.locator("blockquote")).toHaveText("Target");
  await page.setViewportSize({ width: 375, height: 560 });
  await expect(toolbar).toBeInViewport({ ratio: 1 });
  await expect(word).toBeInViewport({ ratio: 1 });
});

test("the docked toolbar follows native handles and keeps the last line visible", async ({ page, isMobile }) => {
  test.skip(!isMobile, "Native touch selection");
  await page.route("**/api/translate", route => route.fulfill({ json: { translation: "попробуй снова" } }));
  await openMessage(page, "user", "Longer message. ".repeat(120) + "Try again");
  const word = page.getByRole("button", { name: "Actions for word again" });
  const toolbar = page.getByRole("toolbar");
  await expect(word).toBeInViewport();
  await word.evaluate(node => getSelection()!.selectAllChildren(node));
  await expect(toolbar.locator("blockquote")).toHaveText("again");
  await page.getByRole("button", { name: "Actions for word Try" }).evaluate(node => {
    const selection = getSelection()!;
    selection.setBaseAndExtent(selection.focusNode!, selection.focusOffset, node.firstChild!, 0);
  });
  await expect(toolbar.locator("blockquote")).toHaveText("Try again");
  await page.setViewportSize({ width: 375, height: 600 });
  await toolbar.getByRole("button", { name: "Translate" }).tap();
  await expect(toolbar).toContainText("попробуй снова");
  await expect(word).toBeInViewport({ ratio: 1 });
  await expect(toolbar).toBeInViewport({ ratio: 1 });
  await toolbar.getByRole("button", { name: "Clear selection" }).tap();
  await expect(toolbar).toHaveCount(0);
  expect(await page.evaluate(() => getSelection()?.toString())).toBe("");
});

test("a native selection cannot cross messages or leak to the composer", async ({ page, isMobile }) => {
  test.skip(!isMobile, "Native touch selection");
  const detail = chatDetail([
    chatMessage({ id: "m1", role: "user", sequence: 1, content: "Try again", status: "complete", clientMessageId: "one" }),
    chatMessage({ id: "m2", role: "assistant", sequence: 2, content: "Good idea", status: "complete", clientMessageId: "two" }),
  ]);
  await mockAuthenticatedChat(page, () => detail);
  await page.goto("/chat?chat=chat-1");
  const first = page.getByRole("button", { name: "Actions for word again" });
  const second = page.getByRole("button", { name: "Actions for word Good" });
  const toolbar = page.getByRole("toolbar");
  await first.evaluate(node => getSelection()!.selectAllChildren(node));
  await expect(toolbar).toBeVisible();
  await second.evaluate(node => getSelection()!.extend(node.firstChild!, 4));
  await expect(toolbar).toHaveCount(0);
  await second.evaluate(node => getSelection()!.selectAllChildren(node));
  await expect(toolbar.locator("blockquote")).toHaveText("Good");
  await page.evaluate(() => getSelection()!.removeAllRanges());
  await expect(toolbar).toHaveCount(0);
  const input = page.locator(".ai-chat-composer textarea");
  await input.fill("a draft");
  await input.selectText();
  await expect(toolbar).toHaveCount(0);
});
