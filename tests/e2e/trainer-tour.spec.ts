import { expect, test, type Page } from "@playwright/test";
import { stubAccount } from "./helpers/account";
import { tourResults } from "./helpers/tour";

const trainer = "/trainer?phrase=figure+out";
async function step(page: Page, name: string) {
  await expect(page.locator(".trainer-tour")).toHaveAttribute("data-step", name);
  await expect(page.locator(".practice-tour__tip")).toBeInViewport({ ratio: 0.99 });
  const targets = page.locator('[data-tour][aria-describedby="tour-instruction"]');
  await expect(targets).toHaveCount(name === "captions" ? 2 : 1);
  await expect(targets.first()).toBeInViewport({ ratio: 0.95 });
}

test.beforeEach(async ({ page }) => {
  await stubAccount(page, { phrases: [{ id: "example", text: "try this", status: "to_learn" }] });
  await page.route("https://youglish.com/public/emb/widget.js", route => route.fulfill({
    contentType: "application/javascript",
    body: `
      window.YG = { Widget: class {
        constructor(id, { events }) { this.events = events; }
        fetch() {
          if (${page.url().endsWith("#empty")}) return this.events.onFetchDone({ totalResult: 0 });
          this.events.onFetchDone({ totalResult: ${page.url().endsWith("#single") ? 1 : 2} });
          this.previous();
          this.events.onPlayerReady();
          if (${page.url().endsWith("#autoplay")}) this.events.onPlayerStateChange({ state: 1 });
          else this.pause();
        }
        clip(n, caption) {
          caption = caption.replace("figure out", ${JSON.stringify(new URL(page.url()).searchParams.get("phrase"))});
          this.video = "example000" + n;
          this.events.onVideoChange({ video: this.video, trackNumber: n - 1 });
          this.events.onCaptionChange({ video: this.video, id: "c1", current_time: 15, caption });
        }
        next() {
          if (${!page.url().endsWith("#pending")}) this.clip(2, "We can [[[figure out]]] the answer.");
        }
        previous() { this.clip(1, "Can you [[[figure out]]] the puzzle?"); }
        play() {
          this.events.onPlayerStateChange({ state: 1 });
          if (this.started) return;
          this.started = true;
          this.events.onCaptionChange({ video: this.video, id: "c2", current_time: 18, caption: "Look for clues." });
        }
        pause() { this.events.onPlayerStateChange({ state: 2 }); }
        move() {
          this.events.onCaptionChange({ video: this.video, id: "c1", current_time: 15, caption: "Can you [[[figure out]]] the puzzle?" });
        }
      } };
      window.onYouglishAPIReady();
    `,
  }));
});

async function navigate(page: Page) {
  await step(page, "next");
  await expect(page.locator("#captionText")).toContainText("puzzle");
  await page.locator("#saveExampleBtn").click({ force: true });
  await step(page, "next");
  await page.locator('[data-tour="next-video"]').click();
  await step(page, "previous");
  await expect(page.locator("#captionText")).toContainText("answer");
  await page.locator('[data-tour="previous-video"]').click();
  await step(page, "playback");
  await expect(page.locator("#captionText")).toContainText("puzzle");
  await page.locator('[data-tour="play-pause"]').click();
  await step(page, "captions");
  await expect(page.locator("#captionText")).toContainText("clues");
}

test("the standalone guide uses real controls, keeps demo changes isolated and stays in the trainer", async ({ page }) => {
  const writes: string[] = [];
  page.on("request", r => {
    if (r.method() !== "GET" && /\/api\/(videos|phrases|practice-memory|progress\/playback)/.test(r.url())) writes.push(r.url());
  });
  await page.route("**/api/translate", route => route.fulfill({ json: { translation: "головоломка" } }));
  const results = await tourResults(page, "trainer");
  const practice = await tourResults(page, "practice");
  await page.goto(trainer + "&from=practice");
  await navigate(page);
  await expect(page.locator("#prevCaptionBtn")).toBeEnabled();
  await page.locator("#prevCaptionBtn").click();
  await step(page, "word");
  await expect(page.locator("#tour-instruction")).toContainText("puzzle");
  await page.locator("#captionText mark").click({ force: true });
  await step(page, "word");
  await page.locator("#captionText").getByText("puzzle?").click();
  await step(page, "add");
  await expect(page.getByRole("textbox", { name: "Translation" })).toHaveValue("головоломка");
  const addWord = page.locator('[data-tour="add-word"]');
  await expect(addWord).toHaveAccessibleName("To Learn");
  await page.locator("#captionText mark").click({ force: true });
  await step(page, "add");
  await addWord.click();
  await expect(addWord).toHaveAccessibleName("In vocabulary");
  await expect(addWord.locator(".save-check")).toBeVisible();
  await expect(addWord).toBeDisabled();
  // A late scroll adjustment after the translation panel changes can hide the header.
  await page.evaluate(() => window.scrollTo({ top: document.body.scrollHeight, behavior: "instant" }));
  await step(page, "save");
  await page.locator("#watchFullVideoBtn").click();
  await expect(page.locator(".trainer-tour")).toHaveAttribute("data-step", "done");
  await expect(page.locator("#watchFullVideoBtn")).toHaveAccessibleName("Saved to Videos");
  await expect.poll(() => results).toEqual(["completed"]);
  await page.getByRole("link", { name: "Finish" }).click();
  await expect(page.locator(".trainer-tour")).toHaveCount(0);
  await expect(page.locator("#captionText")).toContainText("puzzle");
  await expect(page).toHaveURL(trainer + "&from=practice&study=en");
  await expect(page.locator("#watchFullVideoBtn")).toHaveAccessibleName("Save to Videos");
  await page.reload();
  await expect(page.locator("#captionText")).toContainText("puzzle");
  await expect(page.locator(".trainer-tour")).toHaveCount(0);
  expect(practice).toEqual([]);
  expect(writes).toEqual([]);
});

test("only caption navigation can be skipped inside the trainer guide", async ({ page }) => {
  await page.route("**/api/translate", route => route.fulfill({ status: 503, json: { error: "Offline" } }));
  const results = await tourResults(page, "trainer");
  await page.goto(trainer);
  await navigate(page);
  await page.getByRole("link", { name: "Skip captions" }).click();
  await step(page, "word");
  await page.locator("#captionText").getByText("clues.").click();
  await step(page, "add");
  await expect(page.locator("#translationResult")).toContainText("Offline");
  await page.getByRole("button", { name: "To Learn", exact: true }).click();
  await step(page, "save");
  await page.keyboard.press("Escape");
  await expect(page.locator(".trainer-tour")).toHaveCount(0);
  await expect(page.locator("#captionText")).toContainText("puzzle");
  expect(results).toEqual([]);
});

test("Not now restores the original phrase and only defers the tour for this visit", async ({ page }) => {
  const results = await tourResults(page, "trainer");
  const url = "/trainer?phrase=try+this&phraseId=example&from=practice&play=1";
  await page.goto(url);
  await step(page, "next");
  await page.getByRole("link", { name: "Not now" }).click();
  await expect(page.locator(".trainer-tour")).toHaveCount(0);
  await expect(page).toHaveURL(url + "&study=en");
  await expect(page.locator("#viewerPhrase")).toHaveText("try this");
  await expect(page.locator("#viewerQuery")).toBeEditable();
  expect(results).toEqual([]);
  await page.reload();
  await step(page, "next");
});

test("Skip works while loading and Settings can replay only this guide", async ({ page }) => {
  const results = await tourResults(page, "trainer");
  await page.goto(trainer + "#pending");
  await step(page, "next");
  await page.locator("#nextVideoBtn").click();
  await expect(page.locator("#captionText")).toContainText("puzzle");
  await step(page, "next");
  await page.getByRole("link", { name: "Skip tour" }).click();
  await expect(page.locator(".trainer-tour")).toHaveCount(0);
  await expect(page.locator("#captionText")).toContainText("puzzle");
  expect(results).toEqual(["skipped"]);
  await page.goto(trainer);
  await expect(page.locator("#captionText")).toContainText("puzzle");
  await expect(page.locator(".trainer-tour")).toHaveCount(0);
  await page.goto("/settings");
  await page.getByRole("link", { name: "Video tour" }).click();
  await step(page, "next");
  await page.getByRole("link", { name: "Not now" }).click();
  await expect(page.locator(".trainer-tour")).toHaveCount(0);
  expect(results).toEqual(["skipped"]);
});

test("only one video goes straight to the playback controls", async ({ page }) => {
  await tourResults(page, "trainer");
  await page.goto(trainer + "#single");
  await step(page, "playback");
});

test("a failed tour write still opens the regular player without restarting", async ({ page }) => {
  await page.route("**/api/settings/trainer-tour", route => route.fulfill({ status: 503 }));
  await page.goto(trainer + "&tour=1");
  await step(page, "next");
  await page.getByRole("link", { name: "Skip tour" }).click();
  await expect(page.locator(".trainer-tour")).toHaveCount(0);
  await expect(page.locator("#captionText")).toContainText("puzzle");
  await expect(page.locator("#exampleMessage")).toContainText("tour may appear again");
  await expect(page).toHaveURL(trainer + "&study=en");
});

test("an autoplaying clip can be paused and resumed before caption navigation", async ({ page }) => {
  await tourResults(page, "trainer");
  await page.goto(trainer + "#autoplay");
  await step(page, "next");
  await page.locator("#nextVideoBtn").click();
  await step(page, "previous");
  await page.locator("#prevVideoBtn").click();
  await step(page, "playback");
  await page.getByRole("button", { name: "Pause playback" }).click();
  await step(page, "playback");
  await page.getByRole("button", { name: "Play playback" }).click();
  await step(page, "captions");
});

test("an unavailable example can be deferred without completing the tour", async ({ page }) => {
  const results = await tourResults(page, "trainer");
  await page.goto(trainer + "#empty");
  await expect(page.locator(".trainer-tour")).toHaveAttribute("data-step", "unavailable");
  await page.getByRole("link", { name: "Not now" }).click();
  await expect(page.locator(".trainer-tour")).toHaveCount(0);
  await expect(page.locator("#noResults")).toBeVisible();
  expect(results).toEqual([]);
});

test("saved clips and full videos bypass onboarding", async ({ page }) => {
  const requests: string[] = [];
  page.on("request", r => {
    if (r.url().endsWith("/api/settings/trainer-tour")) requests.push(r.url());
  });
  await tourResults(page, "trainer");
  await page.goto(trainer + "&exampleId=missing");
  await expect(page.locator("#status")).toContainText("Could not load saved examples.");
  await page.goto("/trainer?fullVideo=1&video=example0001&query=figure+out&restoreQuery=figure+out&restoreAnchorTime=4");
  await expect(page.locator("body")).toHaveClass(/full-video-mode/);
  await expect(page.locator(".trainer-tour")).toHaveCount(0);
  expect(requests).toEqual([]);
});
