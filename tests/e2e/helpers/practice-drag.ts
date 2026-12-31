import { expect, type Locator, type Page } from "@playwright/test";

export async function center(locator: Locator) {
  await expect(locator).toBeInViewport();
  const box = (await locator.boundingBox())!;
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
}

export async function drag(page: Page, touch: boolean, text: string, destination: Locator, cancel = false) {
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
