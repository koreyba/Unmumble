import { expect, test, type Page } from "@playwright/test";

const trainer = "/trainer?phrase=figure+out&tour=1";
async function step(page: Page, name: string) {
  await expect(page.locator(".trainer-tour")).toHaveAttribute("data-step", name);
  await expect(page.locator(".practice-tour__tip")).toBeInViewport({ ratio: 0.99 });
  const targets = page.locator('[data-tour][aria-describedby="tour-instruction"]');
  await expect(targets).toHaveCount(name === "captions" ? 2 : 1);
  await expect(targets.first()).toBeInViewport({ ratio: 0.95 });
}

test.beforeEach(async ({ page }) => {
  await page.route("**/api/session", route => route.fulfill({ json: { user: { id: "learner" } } }));
  await page.route("https://youglish.com/public/emb/widget.js", route => route.fulfill({
    contentType: "application/javascript",
    body: `
      window.YG = { Widget: class {
        constructor(id, { events }) { this.events = events; }
        fetch() {
          this.events.onFetchDone({ totalResult: 2 });
          this.previous();
          this.events.onPlayerReady();
          if (${page.url().endsWith("#autoplay")}) this.events.onPlayerStateChange({ state: 1 });
          else this.pause();
        }
        clip(n, caption) {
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

test("video guide uses real controls and returns to Practice with a second temporary word", async ({ page }) => {
  const writes: string[] = [];
  page.on("request", r => {
    if (r.method() !== "GET" && /\/api\/(videos|phrases|practice-memory)/.test(r.url())) writes.push(r.url());
  });
  await page.route("**/api/translate", route => route.fulfill({ json: { translation: "головоломка" } }));
  await page.goto("/practice?tour=1#resume=figure+out&translation=understand");
  await expect(page.locator(".practice-tour")).toHaveAttribute("data-step", "move");
  await page.evaluate(href => {
    history.replaceState(history.state, "", "#resume=figure+out&translation=understand");
    location.assign(href);
  }, trainer + "&from=practice");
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
  await step(page, "back");
  await expect(page.locator("#watchFullVideoBtn")).toHaveAccessibleName("Saved to Videos");
  await expect(page.locator("#backBtn")).toHaveClass(/tour-back/);
  await page.locator("#backBtn").click();
  await expect(page.locator(".practice-tour")).toHaveAttribute("data-step", "move");
  const extra = page.locator('[data-practice-id="tour-caption"]');
  await expect(page.locator('[data-tour="practice-word"]')).toHaveAttribute("data-practice-id", "tour-word");
  await expect(extra.locator(".phrase-row__text")).toHaveText("puzzle");
  await expect(extra.locator(".phrase-row__ipa")).toHaveText("головоломка");
  await expect(extra.locator(".phrase-row__context")).toContainText("Can you figure out the puzzle?");
  expect(writes).toEqual([]);
});

test("only caption navigation can be skipped inside the trainer guide", async ({ page }) => {
  await page.route("**/api/translate", route => route.fulfill({ status: 503, json: { error: "Offline" } }));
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
  await step(page, "back");
  await page.locator("#backBtn").click();
  await expect(page.locator(".practice-tour")).toHaveAttribute("data-step", "type");
});

test("the guide waits for a new clip but the return arrow still works while loading", async ({ page }) => {
  await page.goto(trainer + "#pending");
  await page.locator("#nextVideoBtn").click();
  await expect(page.locator("#captionText")).toContainText("puzzle");
  await step(page, "next");
  await page.getByRole("link", { name: "Skip tour" }).click();
  await step(page, "back");
  await page.locator("#backBtn").click();
  await expect(page).toHaveURL(/practice\?tour=1/);
});

test("an autoplaying clip can be paused and resumed before caption navigation", async ({ page }) => {
  await page.goto(trainer + "#autoplay");
  await page.locator("#nextVideoBtn").click();
  await page.locator("#prevVideoBtn").click();
  await step(page, "playback");
  await page.getByRole("button", { name: "Pause playback" }).click();
  await step(page, "playback");
  await page.getByRole("button", { name: "Play playback" }).click();
  await step(page, "captions");
});
