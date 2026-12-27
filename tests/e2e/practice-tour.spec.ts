import { expect, test, type Page } from "@playwright/test";
import { stubCatalog } from "./helpers/catalog";

async function swipe(page: Page, touch: boolean, dx: number) {
  const box = (await page.locator(".phrase-row--practice").boundingBox())!;
  const start = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
  const end = { x: start.x + dx, y: start.y };
  if (touch) {
    const session = await page.context().newCDPSession(page);
    await session.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [start] });
    await session.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [end] });
    await session.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
    await session.detach();
  } else {
    await page.mouse.move(start.x, start.y);
    await page.mouse.down();
    await page.mouse.move(end.x, end.y, { steps: 6 });
    await page.mouse.up();
  }
}

async function step(page: Page, name: string) {
  await expect(page.locator(".practice-tour")).toHaveAttribute("data-step", name);
  await expect(page.locator(".practice-tour__tip")).toBeInViewport({ ratio: 0.99 });
}

test("Practice tour uses the trainer, swipes and repeated ratings without saving to the real list", async ({ page, isMobile }) => {
  if (isMobile) await page.setViewportSize({ width: 360, height: 720 });
  await page.route("https://youglish.com/**", route => route.fulfill({ contentType: "application/javascript", body: "" }));
  await page.route("**/api/session", route => route.fulfill({ json: { user: null } }));
  const writes: string[] = [];
  page.on("request", r => {
    if (r.method() !== "GET" && /\/api\/(phrases|practice-memory)/.test(r.url())) writes.push(r.url());
  });
  await page.goto("/practice?tour=1");
  await step(page, "type");
  await page.evaluate(() => {
    localStorage.setItem("unmumble-guest-library-v1", JSON.stringify({ version: 2, statuses: { "preset-0": "learnt" } }));
    localStorage.setItem("unmumble-guest-review-v1", JSON.stringify({ version: 1, events: {} }));
    sessionStorage.setItem("unmumble-practice-tab-v1", "review");
  });
  const stored = () => page.evaluate(() => [
    localStorage.getItem("unmumble-guest-library-v1"),
    localStorage.getItem("unmumble-guest-review-v1"),
    sessionStorage.getItem("unmumble-practice-tab-v1"),
  ]);
  const before = await stored();
  await expect(page.getByRole("tab", { selected: true })).toContainText("To Learn");
  await expect(page.getByRole("article")).toHaveCount(0);
  await page.getByRole("button", { name: /figure out/ }).click();
  await step(page, "save");
  await expect(page.getByRole("searchbox")).toHaveValue("figure out");
  await page.getByRole("button", { name: "Add phrase" }).click();
  await step(page, "listen");
  await expect(page.locator(".phrase-row__context")).toContainText("I can't figure out how this works.");
  await page.getByRole("button", { name: "Open in trainer" }).click();
  await expect(page).toHaveURL(/\/trainer\?.*play=1.*tour=1/);
  await expect(page.locator("#viewerPhrase")).toHaveText("figure out");
  await page.locator("#backBtn").click();
  await step(page, "move");
  await expect(page.locator(".phrase-row__text")).toHaveText("figure out");
  await swipe(page, isMobile, 25);
  await step(page, "move");
  await swipe(page, isMobile, 120);
  await step(page, "learning");
  const learning = page.getByRole("tab", { name: /Learning Now/ });
  await learning.click();
  await step(page, "review");
  await page.getByRole("tab", { name: /Review/ }).click();
  await step(page, "schedule");
  await expect(page.locator(".repeat-row")).toHaveCount(1);
  await page.getByRole("button", { name: "Add to review: figure out" }).click();
  for (const [i, rating] of ["good", "again", "easy"].entries()) {
    if (i === 2) await page.getByRole("button", { name: "Review again" }).click();
    await step(page, "recall");
    await expect(page.locator("#tour-title")).toHaveText("Review " + (i + 1));
    await expect(page.locator(".repeat-row__translation")).toHaveCount(0);
    await page.getByRole("button", { name: "Show translation" }).click();
    await step(page, "rate");
    await expect(page.locator(".repeat-row__translation")).toHaveText("find the answer, understand");
    await page.locator('button[data-rating="' + rating + '"]').click();
    if (i > 0) await step(page, "back");
  }
  await learning.click();
  await step(page, "mark");
  await swipe(page, isMobile, 120);
  await step(page, "learned");
  await page.getByRole("tab", { name: /Learned/ }).click();
  await step(page, "restore");
  await expect(page.getByRole("link", { name: "Finish" })).toBeVisible();
  await swipe(page, isMobile, 125);
  await step(page, "restore");
  await swipe(page, isMobile, -120);
  await step(page, "done");
  await expect(page.getByRole("tab", { selected: true })).toContainText("Learning Now");
  await expect(page.locator(".phrase-row__text")).toHaveText("figure out");
  expect(writes).toEqual([]);
  expect(await stored()).toEqual(before);
  await page.getByRole("link", { name: "Replay tour" }).click();
  await step(page, "type");
  await expect(page.getByRole("article")).toHaveCount(0);
});

test("typing a word, skipping playback and leaving the tour restores Practice", async ({ page }) => {
  await stubCatalog(page);
  await page.goto("/practice?tour=1");
  await step(page, "type");
  const search = page.getByRole("searchbox");
  await search.fill("another phrase");
  await step(page, "save");
  await search.press("Enter");
  await step(page, "listen");
  await page.getByRole("button", { name: "Next", exact: true }).click();
  await step(page, "move");
  await page.keyboard.press("ArrowRight");
  await step(page, "learning");
  await page.getByRole("link", { name: "Skip tour" }).click();
  await expect(page).toHaveURL(/\/practice$/);
  await expect(page.locator(".practice-tour")).toHaveCount(0);
  await expect(page.getByRole("tab", { selected: true })).toContainText("Learning Now");
  await expect(page.locator(".phrase-row--practice")).toHaveCount(0);
});
