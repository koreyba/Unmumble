import { expect, test, type Page } from "@playwright/test";
import { tourResults } from "./helpers/tour";
import { stubAccount } from "./helpers/account";

async function newAccount(page: Page) {
  await stubAccount(page);
  return tourResults(page, "practice");
}

async function swipe(page: Page, touch: boolean, dx: number) {
  const box = (await page.locator('[data-tour="practice-word"]').boundingBox())!;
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
  await expect(page.locator('[aria-describedby="tour-instruction"]:not([data-tour])')).toHaveCount(0);
  if (name !== "done") {
    await expect(page.getByRole("link", { name: "MCP connected?" })).toHaveAttribute("href", "/ai");
    await expect(page.locator(".practice-tour__tip a")).toHaveText(["Not now", "Skip tour", "MCP connected?"]);
    if (name !== "translate") await expect(page.locator(".practice-tour__tip button")).toHaveCount(name === "type" ? 1 : 0);
  }
}

test("Practice stays above early feedback and follows the search controls after restyling", async ({ page }) => {
  await newAccount(page);
  await page.goto("/practice");
  await step(page, "type");
  // Simulate the widget finishing before the page replaces its loading view.
  const search = page.locator('[data-tour="practice-search"]');
  const feedback = page.locator("[data-feedback-widget]");
  await feedback.evaluate(widget => { document.body.insertBefore(widget, document.body.firstChild); });
  expect((await search.boundingBox())!.y).toBeLessThan((await feedback.boundingBox())!.y);
  await search.evaluate(node => {
    node.setAttribute("class", "new-toolbar");
    node.style.position = "relative";
  });
  await page.getByRole("searchbox").fill("figure out");
  await step(page, "save");
  const add = page.locator('[data-tour="practice-add"]');
  await expect(add).toHaveAttribute("aria-describedby", "tour-instruction");
  await add.click();
  await step(page, "options");
  await expect(page.locator('[data-tour="phrase-options"]')).toHaveAttribute("aria-describedby", "tour-instruction");
});

test("Practice stays on its page through swipes and repeated reviews without saving to the real list", async ({ page, isMobile }) => {
  if (isMobile) await page.setViewportSize({ width: 360, height: 720 });
  await page.route("https://youglish.com/**", route => route.fulfill({ contentType: "application/javascript", body: "" }));
  const results = await newAccount(page);
  const writes: string[] = [];
  page.on("request", r => {
    if (r.method() !== "GET" && /\/api\/(phrases|practice-memory)/.test(r.url())) writes.push(r.url());
  });
  await page.goto("/practice");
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
  await expect(page.getByRole("article")).toHaveCount(0);
  await expect(page.getByRole("searchbox")).toHaveValue("figure out");
  await page.getByRole("button", { name: "Add phrase" }).click();
  await step(page, "options");
  await expect(page.locator(".phrase-row__ipa")).toHaveCount(0);
  // Neither the editable word nor the menu's status shortcuts advance the tour.
  await page.locator(".phrase-row__text").click();
  await step(page, "options");
  await page.getByRole("button", { name: "Options", exact: true }).click();
  await step(page, "edit");
  await page.getByRole("dialog").locator("button").first().click({ force: true });
  await step(page, "edit");
  await page.getByRole("button", { name: "Edit phrase", exact: true }).click();
  await step(page, "translate");
  const translation = page.locator('[data-tour="phrase-translation"]');
  const save = page.getByRole("button", { name: "Save", exact: true });
  await expect(translation).toHaveValue("");
  await expect(save).toBeDisabled();
  const suggestion = page.getByRole("button", { name: "find the answer, understand", exact: true });
  if (isMobile) await suggestion.tap();
  else await suggestion.click();
  await step(page, "translate");
  await expect(translation).toHaveValue("find the answer, understand");
  await expect(save).toBeEnabled();
  const opened = page.waitForEvent("popup");
  await page.getByRole("link", { name: "MCP connected?" }).click();
  const guide = await opened;
  await expect(guide).toHaveURL(/\/ai$/);
  await expect(guide).toHaveTitle(/MCP/);
  await guide.close();
  await step(page, "translate");
  await expect(translation).toHaveValue("find the answer, understand");
  await translation.fill("разобраться & понять");
  await translation.press("Enter");
  await step(page, "translate");
  await save.click();
  await step(page, "move");
  await expect(page.locator(".practice-tour__top span")).toHaveText("3 / 6");
  await expect(page.locator(".phrase-row__ipa")).toHaveText("разобраться & понять");
  await expect(page.locator(".phrase-row__context")).toContainText("I can't figure out how this works.");
  await page.locator('[data-tour="phrase-play"]').click({ force: true });
  await expect(page).toHaveURL(/\/practice$/);
  await step(page, "move");
  await expect(page.locator(".phrase-row__text")).toHaveText("figure out");
  await expect(page.locator(".phrase-row__ipa")).toHaveText("разобраться & понять");
  await page.locator(".practice-tour__gesture").click({ force: true });
  await page.locator(".phrase-row--practice").click();
  await page.keyboard.press("ArrowRight");
  await step(page, "move");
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
    await step(page, i === 2 ? "back" : "recall");
    if (i < 2) await expect(page.locator("#tour-title")).toHaveText("Review " + (i + 1));
    await expect(page.locator(".repeat-row__translation")).toHaveCount(0);
    await page.getByRole("button", { name: "Show translation" }).click();
    await step(page, "rate");
    await expect(page.locator(".repeat-row__translation")).toHaveText("разобраться & понять");
    await page.locator('button[data-rating="' + rating + '"]').click();
    if (i > 0) await step(page, "back");
  }
  await learning.click();
  await step(page, "mark");
  await swipe(page, isMobile, 120);
  await step(page, "learned");
  await page.getByRole("tab", { name: /Learned/ }).click();
  await step(page, "restore");
  await page.keyboard.press("ArrowLeft");
  await step(page, "restore");
  await swipe(page, isMobile, 125);
  await step(page, "restore");
  await swipe(page, isMobile, -120);
  await step(page, "done");
  await expect(page.locator("#tour-instruction")).toContainText("▶");
  await expect.poll(() => results).toEqual(["completed"]);
  await expect(page.getByRole("link", { name: "Finish" })).toBeVisible();
  await expect(page.getByRole("tab", { selected: true })).toContainText("Learning Now");
  await expect(page.locator(".phrase-row__text")).toHaveText("figure out");
  expect(writes).toEqual([]);
  expect(await stored()).toEqual(before);
  await page.getByRole("link", { name: "Replay tour" }).click();
  await step(page, "type");
  await expect(page.getByRole("article")).toHaveCount(0);
  await page.goto("/practice");
  await expect(page.getByRole("searchbox")).toBeVisible();
  await expect(page.locator(".practice-tour")).toHaveCount(0);
  expect(results).toEqual(["completed"]);
});

test("the tour allows leaving the real translation editor without saving", async ({ page }) => {
  const results = await newAccount(page);
  await page.goto("/practice?signedIn=1");
  await step(page, "type");
  const search = page.getByRole("searchbox");
  await search.fill("another phrase");
  await step(page, "save");
  await search.press("Enter");
  await step(page, "save");
  await page.getByRole("button", { name: "Add phrase" }).click();
  await step(page, "options");
  await page.getByRole("button", { name: "Options", exact: true }).click();
  await page.locator('[data-tour="phrase-edit"]').click();
  await step(page, "translate");
  await expect(page.locator(".practice-tour__tip button")).toHaveCount(0);
  await page.getByRole("link", { name: "Skip tour" }).click();
  await expect(page).toHaveURL(/\/practice$/);
  await expect(page.locator(".practice-tour")).toHaveCount(0);
  await expect(page.getByRole("tab", { selected: true })).toContainText("Learning Now");
  await expect(page.locator(".phrase-row--practice")).toHaveCount(0);
  expect(results).toEqual(["skipped"]);
  await page.reload();
  await expect(page.getByRole("searchbox")).toBeVisible();
  await expect(page.locator(".practice-tour")).toHaveCount(0);
  await page.goto("/settings");
  await page.getByRole("link", { name: "Practice tour" }).click();
  await step(page, "type");
});

function trackTourRequests(page: Page) {
  const requests: string[] = [];
  const tourPaths = ["/api/settings/practice-tour", "/api/settings/trainer-tour", "/trainer-tour.js", "/tour-status.js"];
  page.on("request", r => {
    if (tourPaths.includes(new URL(r.url()).pathname)) requests.push(r.url());
  });
  return requests;
}

test("German learners can use their catalog without loading English guides or replay controls", async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("unmumble.study", "de"));
  await stubAccount(page, { phrases: [{ id: "word", text: "Guten Tag", status: "learning_now" }] });
  await page.route("https://youglish.com/**", route => route.fulfill({ contentType: "application/javascript", body: "" }));
  const requests = trackTourRequests(page);
  await page.goto("/settings");
  await expect(page.locator("#tools-heading")).toBeVisible();
  await expect(page.locator(".settings-tours")).toHaveCount(0);

  for (const replay of [false, true]) {
    await page.goto(replay ? "/practice?tour=1" : "/practice");
    await expect(page.locator(".phrase-row__text")).toHaveText("Guten Tag");
    await expect(page.locator(".practice-tour")).toHaveCount(0);
    await page.goto("/trainer?phrase=Guten+Tag" + (replay ? "&tour=1" : ""));
    await expect(page.locator("#viewerQuery")).not.toHaveAttribute("readonly", "");
    await expect(page.locator('.site-primary-link[href="/library"]')).toHaveCount(1);
    await expect(page.locator(".trainer-tour")).toHaveCount(0);
  }
  expect(requests).toEqual([]);
});

test("guests cannot start either guide even with a replay link", async ({ page }) => {
  const requests = trackTourRequests(page);
  await page.route("**/api/session", route => route.fulfill({ json: { user: null } }));
  await page.route("https://youglish.com/**", route => route.fulfill({ contentType: "application/javascript", body: "" }));
  await page.goto("/practice?tour=1");
  await expect(page.locator(".guest-preview")).toBeVisible();
  await expect(page.locator(".practice-tour")).toHaveCount(0);
  await page.goto("/trainer?phrase=figure+out&tour=1");
  await expect(page.locator("#viewerQuery")).toHaveAttribute("readonly", "");
  await expect(page.locator(".trainer-tour")).toHaveCount(0);
  expect(requests).toEqual([]);
});

test("a failed preference write still lets the learner leave the tour", async ({ page }) => {
  await stubAccount(page);
  await page.route("**/api/settings/practice-tour", route => route.fulfill({ status: 503 }));
  await page.goto("/practice?tour=1");
  await step(page, "type");
  await page.getByRole("link", { name: "Skip tour" }).click();
  await expect(page.getByText(/tour may appear again/)).toBeVisible();
  await expect(page.locator(".practice-tour")).toHaveCount(0);
});

test("Not now and Escape leave Practice pending until the next visit", async ({ page }) => {
  const results = await newAccount(page);
  await page.goto("/practice");
  await step(page, "type");
  await page.getByRole("link", { name: "Not now" }).click();
  await expect(page.locator(".practice-tour")).toHaveCount(0);
  await expect(page.getByRole("tab", { selected: true })).toContainText("Learning Now");
  await page.goto("/practice");
  await step(page, "type");
  await page.keyboard.press("Escape");
  await expect(page.locator(".practice-tour")).toHaveCount(0);
  expect(results).toEqual([]);
});
