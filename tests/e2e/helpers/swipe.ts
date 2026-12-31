import { expect, type Page } from "@playwright/test";

export async function swipe(page: Page, touch: boolean, dx: number, label?: string, cancel = false) {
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
