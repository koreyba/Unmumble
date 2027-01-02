import { expect, test, type Page } from "@playwright/test";
import { stubAccount } from "./helpers/account";
import { stubCatalog } from "./helpers/catalog";

// Simulate the missing timestamp on the first caption of one search result.
test.beforeEach(async ({ page }) => {
  await page.route("https://youglish.com/public/emb/widget.js", route => route.fulfill({
    contentType: "application/javascript",
    body: `
      window.YG = { Widget: class {
        constructor(id, { events }) { this.events = events; }
        fetch(query) {
          queueMicrotask(() => {
            const video = "example0001";
            this.events.onFetchDone({ totalResult: 1 });
            this.events.onVideoChange({ video, trackNumber: 0 });
            this.events.onPlayerReady();
            this.pause();
            this.untimed = query.includes("relentless");
            this.events.onCaptionChange({
              id: "c1", video, current_time: this.untimed ? null : 15,
              caption: "Can you [[[ " + query.replaceAll('"', '').trim() + " ]]] today?"
            });
          });
        }
        play() {
          this.events.onPlayerStateChange({ state: 1 });
          if (this.untimed) {
            this.untimed = false;
            this.events.onCaptionChange({ id: "c2", video: "example0001", current_time: 19, caption: "Keep going." });
          }
        }
        pause() { this.events.onPlayerStateChange({ state: 2 }); }
        setSpeed(speed) { this.events.onSpeedChange({ speed }); }
      } };
      window.onYouglishAPIReady();
    `,
  }));
});

for (const view of ["default", "compact"]) {
  test(`${view} keeps the toolbar above the video and the navigation reachable`, async ({ page, isMobile }) => {
    await stubAccount(page);
    await page.goto(view === "default" ? "/trainer?phrase=tell+me" : "/trainer?view=compact&phrase=tell+me");
    const button = (name: string) => page.getByRole("button", { name, exact: true });
    await expect(button("Save to Videos")).toBeVisible();
    const search = isMobile ? button("Search") : page.getByRole("searchbox");
    const field = (await search.boundingBox())!;
    expect(field.x + field.width).toBeLessThanOrEqual((await button("Save to Videos").boundingBox())!.x);
    await expect(page.locator("mark")).toHaveText("tell me");
    await expect(button("Full phrase")).toBeHidden();
    // A first caption has no observed neighbours. Leave both arrows in place.
    for (const name of ["Previous caption", "Next caption"]) {
      await expect(button(name)).toBeVisible();
      await expect(button(name)).toBeDisabled();
    }
    await expect(button("Menu")).toBeHidden();
    const nav = page.getByRole("navigation", { name: "Primary navigation" });
    await expect(nav.getByRole("link", { name: "Practice" })).toHaveAttribute("aria-current", "page");
    if (isMobile) {
      const bounds = await nav.boundingBox();
      expect(bounds!.y + bounds!.height).toBeCloseTo(page.viewportSize()!.height, 0);
    } else {
      const add = (await page.locator("#addViewerPhraseBtn").boundingBox())!;
      const form = (await page.getByRole("search").boundingBox())!;
      expect(form.x - (add.x + add.width)).toBeCloseTo(12);
      expect(form.width).toBeGreaterThan(276);
      await expect(page.locator(".site-navigation .theme-toggle")).toBeVisible();
      await expect(page.locator(".site-navigation #trainerProgress")).toBeVisible();
      await expect(page.locator(".site-navigation #loginLink")).toBeHidden();
      const links = nav.getByRole("link");
      await expect(links).toHaveText(["Library", "Practice", "AI Chat", "Videos", "Settings"]);
      const top = await page.locator(".viewer-header").boundingBox();
      const boxes = await links.evaluateAll(nodes => nodes.map(n => n.getBoundingClientRect()));
      for (const box of boxes) {
        expect(box.y).toBe(boxes[0].y);
        expect(box.bottom).toBeLessThanOrEqual(top!.y);
      }
    }

    await button("Practice settings").click();
    await expect(page.getByLabel("Accent", { exact: true })).toBeVisible();
    await expect(button("YouGlish")).toHaveAttribute("aria-pressed", "true");
    await button("Close").click();
    await button("Play playback").click();
    await button("Pause playback").click();
    await button("Slow playback").click();
    await expect(button("Slow playback").getByText("0.75×")).toBeVisible();
    await expect(button("Slow playback")).toHaveAttribute("aria-pressed", "true");
    await button("Save current clip").click();
    await expect(button("Remove current clip from saved")).toBeEnabled();
    const practice = page.url();
    await button("Save to Videos").click();
    await expect(button("Saved to Videos")).toBeDisabled();
    await expect(page).toHaveURL(practice);
    await expect(button("Play playback")).toBeVisible();
    await expect(button("Next video")).toBeVisible();
    await expect(search).toBeVisible();
  });
}

test("saving the first untimed caption waits for playback and keeps Practice open", async ({ page }) => {
  await stubAccount(page);
  await page.goto("/trainer?phrase=relentless");
  const button = (name: string) => page.getByRole("button", { name, exact: true });
  await expect(page.locator("mark")).toHaveText("relentless");
  await button("Save to Videos").click();
  await expect(page.locator("#watchFullVideoBtn")).toHaveAttribute("aria-busy", "true");
  await expect(page.getByText("Press Play to finish saving.", { exact: true })).toBeVisible();
  await expect(button("Play playback")).toBeVisible();
  await button("Play playback").click();
  await expect(button("Saved to Videos")).toBeDisabled();
  await expect(page.getByText("Press Play to finish saving.", { exact: true })).toBeHidden();
  await expect(button("Pause playback")).toBeVisible();
  await expect(button("Next video")).toBeVisible();
  await expect(page).toHaveURL(/trainer\?phrase=relentless&study=en$/);
  await page.reload();
  await expect(button("Saved to Videos")).toBeDisabled();
  await page.goto("/videos");
  await expect(button("Continue relentless")).toBeVisible();
});

for (const [action, destination] of [
  ["Save current clip", "practice"], ["Add phrase", "practice"], ["Save to Videos", "videos"],
]) {
  test("guest trainer waits for sign-in before " + action, async ({ page }) => {
    await page.goto("/trainer?phrase=tell+me");
    await expect(page.locator("mark")).toHaveText("tell me");
    await page.getByRole("button", { name: action, exact: true }).click();
    const dialog = page.getByRole("dialog", { name: "Sign in to continue" });
    await expect(dialog).toContainText("tell me");
    expect(await page.evaluate(() => sessionStorage.getItem("unmumble.pendingSave"))).toBeNull();
    await expect(page).toHaveURL(/\/trainer\?/);
    await dialog.getByRole("button", { name: "Close" }).click();
    await expect(dialog).toBeHidden();
    await expect(page.locator("mark")).toHaveText("tell me");
    expect(await page.evaluate(() => sessionStorage.getItem("unmumble.pendingSave"))).toBeNull();
    await page.getByRole("button", { name: action, exact: true }).click();
    const link = dialog.getByRole("link", { name: "Sign in with Google" });
    const target = new URL(await link.getAttribute("href") as string, page.url()).searchParams.get("returnTo");
    expect(target).toMatch(new RegExp("^/" + destination + "[?]save="));
    expect(await page.evaluate(() => localStorage.getItem("unmumble-guest-library-v1"))).toBeNull();
    const account = await stubAccount(page);
    await page.route("**/sign-in?*", route => route.fulfill({ status: 303, headers: { location: target! } }));
    await link.click();
    if (destination === "videos") {
      await expect(page.getByRole("button", { name: "Continue tell me" })).toBeVisible();
      expect(account.videos).toMatchObject([{ videoId: "example0001", restoreAnchorTime: 15 }]);
    } else {
      await expect(page.locator(".phrase-row__text")).toHaveText("tell me");
      expect(account.examples).toHaveLength(action === "Save current clip" ? 1 : 0);
    }
  });
}

test("a failed account video save stays in Practice and can be retried", async ({ page }) => {
  let posts = 0;
  await page.route("**/api/session", route => route.fulfill({ json: { user: { id: "learner" } } }));
  await page.route("**/api/phrases*", route => route.fulfill({ json: { phrases: [], examples: [] } }));
  await page.route("**/api/videos", route => {
    if (route.request().method() === "GET") return route.fulfill({ json: { videos: [] } });
    posts++;
    return posts === 1 ? route.fulfill({ status: 503, json: { error: "Try again" } })
      : route.fulfill({ json: { video: { videoId: "example0001" } } });
  });
  await page.goto("/trainer?phrase=clumsy");
  const save = page.getByRole("button", { name: "Save to Videos", exact: true });
  await save.click();
  await expect(page.locator("#exampleMessage")).toContainText("Could not save");
  await expect(save).toBeEnabled();
  await save.click();
  await expect(page.getByRole("button", { name: "Saved to Videos" })).toBeDisabled();
  await expect(page.locator("#exampleMessage")).toBeEmpty();
  expect(posts).toBe(2);
});

test("search plays a new phrase and only the heading button adds it to Practice", async ({ page, isMobile }) => {
  const account = await stubAccount(page);
  await page.goto("/trainer?phrase=clumsy");
  await expect(page.locator("mark")).toHaveText("clumsy");
  const search = page.getByRole("searchbox", { name: "Search for a word or phrase" });
  const searchButton = page.getByRole("button", { name: "Search", exact: true });
  const savedCards = () => account.phrases.filter(card => card.status !== "pick");
  const before = await page.locator("#playPauseBtn").boundingBox();
  if (isMobile) {
    await expect(search).toBeHidden();
    await searchButton.tap();
    await expect(search).toBeFocused();
    await expect(page.locator("#addViewerPhraseBtn")).toBeHidden();
  }
  await expect(page.locator("#trainerSignIn")).toBeHidden();
  await search.fill("cancel this");
  if (isMobile) await page.getByRole("button", { name: "Cancel" }).tap();
  else await search.press("Escape");
  await expect(page.locator("h1")).toHaveText("clumsy");
  if (isMobile) await searchButton.tap();
  await expect(search).toHaveValue("");
  expect((await page.locator("#playPauseBtn").boundingBox())!.y).toBeCloseTo(before!.y);
  await search.fill("  give  it a shot  ");
  if (isMobile) await searchButton.tap();
  else await search.press("Enter");
  await expect(page.locator("h1")).toHaveText("give it a shot");
  await expect(page.locator("mark")).toHaveText("give it a shot");
  expect(new URL(page.url()).searchParams.get("phraseId")).toBeNull();
  expect(savedCards()).toEqual([]);
  await page.getByRole("button", { name: "Add phrase" }).click();
  const saved = page.getByRole("button", { name: "Phrase saved" });
  await expect(saved).toBeDisabled();
  expect(savedCards()).toMatchObject([{ text: "give it a shot", status: "to_learn" }]);
  const id = new URL(page.url()).searchParams.get("phraseId");
  expect(id).toBeTruthy();
  if (isMobile) await searchButton.tap();
  await search.fill("Give it a shot");
  await search.press("Enter");
  await expect(page.locator("h1")).toHaveText("Give it a shot");
  await expect(saved).toBeDisabled();
  expect(new URL(page.url()).searchParams.get("phraseId")).toBe(id);
  expect(savedCards()).toHaveLength(1);
});

test("older guest trainer cards keep their saved clips", async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("unmumble-guest-library-v1", JSON.stringify({
    version: 2, statuses: { "base-1": "learning_now" },
    savedExamples: [{
      id: "clip-1", phraseId: "base-1", provider: "youglish", externalId: "example0001", query: "you know what I mean",
    }],
  })));
  await page.goto("/trainer?phrase=you+know+what+I+mean&phraseId=base-1");
  await expect(page.getByRole("button", { name: "Phrase saved" })).toBeDisabled();
  await expect(page.locator("#savedExampleCount")).toHaveText("1");
});

test("text-only links recognise saved guest catalog phrases", async ({ page }) => {
  await stubCatalog(page);
  await page.addInitScript(() => localStorage.setItem("unmumble-guest-library-v1", JSON.stringify({
    version: 2, statuses: { "fixture-atom-4": "to_learn", "fixture-atom-2": "pick" },
  })));
  await page.goto("/trainer?phrase=I+can+see&play=1");
  const saved = page.getByRole("button", { name: "Phrase saved" });
  await expect(saved).toBeDisabled();
  await expect(page).toHaveURL(/phraseId=fixture-atom-4/);
  await page.goto("/trainer?phrase=a+couple+of&play=1");
  await expect(page.getByRole("button", { name: "Add phrase" })).toBeEnabled();
  await page.goto("/trainer?phrase=i+can+see&play=1");
  await expect(saved).toBeDisabled();
  await expect(page).toHaveURL(/phraseId=fixture-atom-4/);
});

test("account search clears the previous card and lets the user retry a failed add", async ({ page, isMobile }) => {
  const writes: unknown[] = [];
  await page.route("**/api/session", route => route.fulfill({ json: { user: { id: "learner" } } }));
  await page.route("**/api/phrases*", route => {
    if (route.request().method() === "GET") {
      return route.fulfill({ json: { phrases: [{ id: "first", text: "clumsy", status: "learnt" }], examples: [] } });
    }
    writes.push(route.request().postDataJSON());
    if (writes.length === 1) return route.fulfill({ status: 503, json: { error: "Try again" } });
    return route.fulfill({ json: { id: "second", status: "to_learn" } });
  });
  await page.route("**/api/examples*", route => route.fulfill({ json: { examples: [] } }));
  await page.goto("/trainer?phrase=clumsy&phraseId=first");
  await expect(page.getByRole("button", { name: "Phrase saved" })).toBeDisabled();
  if (isMobile) await page.getByRole("button", { name: "Search" }).tap();
  const input = page.getByRole("searchbox");
  await input.fill("almost");
  await input.press("Enter");
  await expect(page.locator("mark")).toHaveText("almost");
  const add = page.getByRole("button", { name: "Add phrase" });
  await expect(add).toBeEnabled();
  expect(writes).toEqual([]);
  expect(new URL(page.url()).searchParams.has("phraseId")).toBe(false);
  await add.click();
  await expect(page.locator("#exampleMessage")).toContainText("Try again");
  await add.click();
  await expect(page.getByRole("button", { name: "Phrase saved" })).toBeDisabled();
  expect(writes).toMatchObject([{ text: "almost" }, { text: "almost" }]);
  expect(new URL(page.url()).searchParams.get("phraseId")).toBe("second");
});

test("a 240-character heading opens in full without displacing playback", async ({ page, isMobile }) => {
  if (isMobile) await page.setViewportSize({ width: 320, height: 568 });
  for (const phrase of ["At the end of the day I would ".repeat(8).trim(), "m".repeat(240)]) {
    await page.goto("/trainer?phrase=" + encodeURIComponent(phrase));
    await expect(page.locator("#watchFullVideoBtn")).toBeVisible();
    const theme = page.locator(isMobile ? ".viewer-header .theme-toggle" : ".site-navigation .theme-toggle");
    await expect(theme).toBeVisible();
    await expect(page.locator("[data-theme-toggle]:visible")).toHaveCount(1);
    const previous = await page.locator("html").getAttribute("data-theme");
    await theme.click();
    await expect(page.locator("html")).toHaveAttribute("data-theme", previous === "dark" ? "light" : "dark");
    const title = page.locator("h1");
    const heading = (await title.boundingBox())!;
    expect(heading.width).toBeGreaterThan(90);
    if (isMobile) {
      expect(heading.x + heading.width).toBeLessThanOrEqual((await theme.boundingBox())!.x);
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
    }
    const rows = await title.evaluate(node => node.clientHeight / parseFloat(getComputedStyle(node).lineHeight));
    expect(rows).toBeLessThan(2.1);
    const play = page.locator("#playPauseBtn");
    const before = (await play.boundingBox())!;
    const frame = (await page.locator("#widgetFrame").boundingBox())!;
    expect(before.y + before.height).toBeLessThan(frame.y);
    const buttons = await page.locator("#playerControls button:visible").evaluateAll(nodes =>
      nodes.map(node => {
        const { x, y, width, height } = node.getBoundingClientRect();
        return { x, right: x + width, center: y + height / 2, width, height };
      }));
    expect(buttons).toHaveLength(7);
    for (const button of buttons) {
      expect(button.x).toBeGreaterThanOrEqual(0);
      expect(button.right).toBeLessThanOrEqual(page.viewportSize()!.width);
      expect(Math.min(button.width, button.height)).toBeGreaterThanOrEqual(44);
      expect(button.center).toBeCloseTo(before.y + before.height / 2, 0);
    }
    await page.getByRole("button", { name: "Full phrase" }).click();
    const dialog = page.getByRole("dialog", { name: "Full phrase" });
    await expect(dialog).toContainText(phrase);
    expect(await dialog.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
    await dialog.getByRole("button", { name: "Close" }).click();
    expect((await play.boundingBox())!.y).toBeCloseTo(before.y, 0);
  }
});

test("looking up a caption word pauses playback and leaves it paused until Play", async ({ page, isMobile }) => {
  await page.route("**/api/translate", route => route.fulfill({ json: { translation: "Здоровый" } }));
  await page.goto("/trainer?phrase=healthy&play=1");
  const play = page.getByRole("button", { name: "Play playback" });
  const pause = page.getByRole("button", { name: "Pause playback" });
  const word = page.locator("#captionText mark .caption-word");
  await expect(pause).toBeVisible();
  if (isMobile) await word.tap();
  else await word.click();
  await expect(play).toBeVisible();
  await expect(page.getByRole("textbox", { name: "Translation" })).toHaveValue("Здоровый");
  await page.locator("#captionText .caption-word").first().click();
  await expect(page.locator("#translationSource")).toHaveText("Can");
  await page.getByRole("button", { name: "Hide translation" }).click();
  await expect(play).toBeVisible();
  await play.click();
  await expect(pause).toBeVisible();
  await word.press("Enter");
  await expect(play).toBeVisible();
  await expect(page.locator("#translationSource")).toHaveText("healthy");
});

test("the translation row saves the edited word meaning separately from the line", async ({ page, isMobile }) => {
  const account = await stubAccount(page);
  await page.route("**/api/translate", route => {
    const { text } = route.request().postDataJSON();
    return route.fulfill({ json: { translation: text === "Can" ? "Могу" : "Можешь сегодня мне сказать?" } });
  });
  if (isMobile) await page.setViewportSize({ width: 320, height: 680 });
  await page.goto("/trainer?phrase=tell+me");
  const word = page.locator("#captionText .caption-word").first();
  await word.click();
  const card = page.getByRole("region", { name: "Can", exact: true });
  const input = card.getByRole("textbox", { name: "Translation" });
  const save = card.getByRole("button", { name: "To Learn" });
  await expect(word).toHaveAttribute("aria-expanded", "true");
  await expect(input).toHaveValue("Могу");
  await expect(card.locator("#translationSource")).toBeHidden();
  expect((await card.boundingBox())!.height).toBeLessThan(60);
  await input.fill("я".repeat(1_001));
  await expect(save).toBeDisabled();
  await expect(card).toContainText("Up to 1000 characters.");
  expect(await card.evaluate(node => node.scrollWidth <= node.clientWidth)).toBe(true);
  await input.fill("  ");
  await expect(save).toBeDisabled();
  await input.fill("Можешь");
  await card.getByRole("button", { name: "Translate line" }).click();
  await expect(card).toContainText("Можешь сегодня мне сказать?");
  await expect(input).toHaveValue("Можешь");
  await save.click();
  await expect(card.getByRole("button", { name: "In vocabulary" })).toBeDisabled();
  expect(account.phrases.filter(p => p.status === "to_learn")).toMatchObject([
    { text: "Can", translation: "Можешь", context: "Can you tell me today?" },
  ]);
  await page.keyboard.press("Escape");
  await expect(card).toBeHidden();
  await expect(word).not.toHaveAttribute("aria-expanded", "true");
});

async function captionSpeaker(page: Page, voices: Partial<SpeechSynthesisVoice>[]) {
  await page.addInitScript(available => {
    Object.defineProperty(window, "SpeechSynthesisUtterance", {
      value: class { constructor(public text: string) {} },
    });
    let requested = false;
    Object.defineProperty(window, "speechSynthesis", { value: {
      getVoices() {
        // Chrome may only populate the list after the first request.
        if (requested) return available;
        requested = true;
        return [];
      },
      speak(utterance: SpeechSynthesisUtterance) {
        document.body.dataset.spoken = [utterance.text, utterance.lang, utterance.voice?.name].join("|");
        utterance.onend?.(new Event("end") as SpeechSynthesisEvent);
      },
      cancel() {},
    } });
  }, voices);
  await page.route("**/api/translate", route => route.fulfill({ json: { translation: "их" } }));
  await page.goto("/trainer?phrase=their");
  await page.locator("#captionText .caption-word").filter({ hasText: /^their$/ }).click();
  return page.getByRole("button", { name: "Listen to “their”" });
}

test("caption pronunciation prefers a natural English voice from the first tap", async ({ page }) => {
  const speak = await captionSpeaker(page, [
    { name: "Daniel", lang: "en-GB", default: true, localService: true },
    { name: "Albert", lang: "en-US", localService: true },
    { name: "Samantha", lang: "en-US", localService: true },
  ]);
  await speak.click();
  await expect(page.locator("body")).toHaveAttribute("data-spoken", "their|en-US|Samantha");
});

for (const local of ["Samantha", ""]) {
  test(`offline caption pronunciation falls back to ${local || "language only"}`, async ({ page }) => {
    const voices = [{ name: "Google US English", lang: "en-US", default: true, localService: false }];
    if (local) voices.push({ name: local, lang: "en-US", default: false, localService: true });
    const speak = await captionSpeaker(page, voices);
    await speak.click();
    await expect(page.locator("body")).toHaveAttribute("data-spoken", "their|en-US|Google US English");
    await page.evaluate(() => { Object.defineProperty(navigator, "onLine", { value: false }); });
    await speak.click();
    await expect(page.locator("body")).toHaveAttribute("data-spoken", "their|en-US|" + local);
  });
}

test("switching words stops pronunciation and clears the previous line translation", async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(window, "speechSynthesis", { value: {
      speak(utterance: SpeechSynthesisUtterance) { document.body.dataset.spoken = utterance.text; },
      cancel() { delete document.body.dataset.spoken; },
    } });
  });
  await page.route("**/api/translate", route => route.fulfill({ json: { translation: "Перевод" } }));
  await page.goto("/trainer?phrase=tell+me");
  const words = page.locator("#captionText .caption-word");
  await words.first().click();
  await page.getByRole("button", { name: "Translate line" }).click();
  await expect(page.locator("#lineTranslation")).toHaveText("Перевод");
  const speak = page.getByRole("button", { name: "Listen to “Can”" });
  await speak.click();
  await expect(page.locator("body")).toHaveAttribute("data-spoken", "Can");
  await expect(speak).toHaveAttribute("aria-pressed", "true");
  await words.nth(1).click();
  await expect(page.locator("body")).not.toHaveAttribute("data-spoken");
  await expect(page.locator("#translationSource")).toHaveText("you");
  await expect(page.locator("#lineTranslation")).toBeHidden();
});

test("a failed line lookup can retry without replacing the guest's edited meaning", async ({ page }) => {
  await page.addInitScript(() => Object.defineProperty(window, "speechSynthesis", { value: undefined }));
  let attempts = 0;
  await page.route("**/api/translate", route => {
    const { text } = route.request().postDataJSON();
    if (text === "Can") return route.fulfill({ json: { translation: "Могу" } });
    if (++attempts === 1) return route.fulfill({ status: 502, json: { error: "Try later" } });
    return route.fulfill({ json: { translation: "Можешь сегодня мне сказать?" } });
  });
  await page.goto("/trainer?phrase=tell+me");
  await page.locator("#captionText .caption-word").first().click();
  await expect(page.locator("#speakTranslationBtn")).toBeHidden();
  const field = page.getByRole("textbox", { name: "Translation" });
  await field.fill("Можешь");
  const line = page.getByRole("button", { name: "Translate line" });
  await line.click();
  await expect(page.locator("#lineTranslation")).toContainText("Try later");
  await line.click();
  await expect(page.locator("#lineTranslation")).toHaveText("Можешь сегодня мне сказать?");
  await expect(field).toHaveValue("Можешь");
  await page.locator("#translationAddBtn").click();
  await expect(page.locator("#signInSelection")).toHaveText("Can");
  await page.getByRole("dialog").getByRole("button", { name: "Close" }).click();
  await expect(field).toBeVisible();
  await expect(field).toHaveValue("Можешь");
  await expect(page.locator("#translationAddBtn")).toBeEnabled();
});

test("dragging from inside a caption word selects whole words in either direction", async ({ page }) => {
  await page.clock.install();
  await page.route("**/api/translate", route => route.fulfill({ json: { translation: "Здоровый" } }));
  await page.goto("/trainer?phrase=don%E2%80%99t+skip+healthy+well-being");
  const words = page.locator("#captionText .caption-word");
  const healthy = words.filter({ hasText: "healthy" });
  const tools = page.getByRole("group", { name: "Selected text" });
  const selected = () => page.evaluate(() => getSelection()?.toString());
  const move = async (text: string, fraction = 0.5) => {
    const box = (await words.filter({ hasText: text }).boundingBox())!;
    await page.mouse.move(box.x + box.width * fraction, box.y + box.height / 2, { steps: 4 });
  };
  await expect(healthy).toBeVisible();
  const play = page.getByRole("button", { name: "Play playback" });
  const pause = page.getByRole("button", { name: "Pause playback" });
  await play.click();
  await expect(pause).toBeVisible();
  await move("healthy");
  await page.mouse.down();
  await move("healthy", 0.7);
  expect(await selected()).toBe("healthy");
  // The caption must stay put while the pointer is still down.
  await expect(play).toBeVisible();
  await move("today");
  expect(await selected()).toBe("healthy well-being today");
  await move("don’t");
  expect(await selected()).toBe("don’t skip healthy");
  await page.mouse.up();
  await expect(play).toBeVisible();
  await tools.getByRole("button", { name: "Translate" }).click();
  await expect(page.locator("#translationSource")).toContainText("don’t skip healthy");

  await expect(page.getByRole("textbox", { name: "Translation" })).toHaveValue("Здоровый");
  await page.clock.fastForward(30_000);
  await expect(play).toBeVisible();
  await page.getByRole("button", { name: "Hide translation" }).click();
  await expect(play).toBeVisible();
  await play.click();
  await expect(pause).toBeVisible();
  await words.filter({ hasText: "today" }).hover();
  await page.mouse.down();
  await move("well-being");
  await page.mouse.up();
  expect(await selected()).toBe("well-being today");
  await expect(play).toBeVisible();
  await tools.getByRole("button", { name: "Listen" }).click();
  await expect(page.locator("h1")).toHaveText("well-being today");
});

test("clicking after a drag still translates just the clicked word", async ({ page }) => {
  await page.route("**/api/translate", route => route.fulfill({ json: { translation: "Здоровый" } }));
  await page.goto("/trainer?phrase=healthy");
  const word = page.locator("#captionText mark .caption-word");
  const box = (await word.boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 4, box.y + box.height / 2);
  await page.mouse.up();
  await expect(page.locator("#selectionPreview")).toContainText("healthy");
  await word.click();
  await expect(page.locator("#translationSource")).toHaveText("healthy");
  await expect(page.locator("#selectionActions")).toBeHidden();
});

test("selection tools dismiss and act on the original words", async ({ page, isMobile }) => {
  const account = await stubAccount(page);
  await page.route("**/api/translate", route => route.fulfill({ json: { translation: "Можешь" } }));
  await page.goto("/trainer?phrase=tell+me");
  const tools = page.getByRole("group", { name: "Selected text" });
  const selectWords = async () => {
    await page.locator("#captionText").evaluate(node => {
      const words = node.querySelectorAll(".caption-word");
      const range = document.createRange();
      range.setStartBefore(words[0]);
      range.setEndAfter(words[1]);
      const selection = window.getSelection()!;
      selection.removeAllRanges();
      selection.addRange(range);
    });
    await expect(tools).toBeVisible();
  };
  const press = async (label: string) => {
    const action = tools.getByRole("button", { name: label, exact: true });
    if (isMobile) await action.tap();
    else await action.click();
    await expect(tools).toBeHidden();
  };
  await expect(page.locator("mark")).toHaveText("tell me");
  // A real drag must work even when it starts on a focusable word.
  const words = page.locator("#captionText .caption-word");
  const start = (await words.nth(0).boundingBox())!;
  const end = (await words.nth(1).boundingBox())!;
  await page.mouse.move(start.x + 1, start.y + start.height / 2);
  await page.mouse.down();
  await page.mouse.move(end.x + end.width - 1, end.y + end.height / 2, { steps: 6 });
  await page.mouse.up();
  await expect(tools).toBeVisible();
  await expect(words.nth(0)).toHaveAttribute("tabindex", "0");
  await press("Clear selection");
  expect(await page.evaluate(() => getSelection()?.toString())).toBe("");
  const play = page.getByRole("button", { name: "Play playback" });
  await play.click();
  await expect(page.getByRole("button", { name: "Pause playback" })).toBeVisible();
  await selectWords();
  await expect(play).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(play).toBeVisible();
  await expect(tools).toBeHidden();
  await selectWords();
  await page.locator("h1").click();
  await expect(tools).toBeHidden();
  await selectWords();
  await page.evaluate(() => getSelection()?.removeAllRanges());
  await expect(tools).toBeHidden();
  await selectWords();
  await press("Translate");
  await expect(page.locator("#translationSource")).toContainText("Can you");
  await expect(page.getByRole("textbox", { name: "Translation" })).toHaveValue("Можешь");
  await selectWords();
  await expect(page.locator("#translationBox")).toBeHidden();
  await press("To Learn");
  await expect(page.locator("#selectionMessage")).toContainText("Added to To Learn");
  const saved = account.phrases.find(p => p.status === "to_learn");
  expect(saved).toMatchObject({ text: "Can you", translation: "Можешь" });
  await selectWords();
  await press("Listen");
  await expect(page.locator("h1")).toHaveText("Can you");
  await expect(page.getByRole("button", { name: "Pause playback" })).toBeVisible();
  expect(new URL(page.url()).searchParams.get("view")).toBeNull();
});

test("choosing a sample starts the selected phrase and respects a later pause", async ({ page }) => {
  await page.goto("/");
  await page.locator(".home-example").nth(1).click();
  await expect(page.locator("mark")).toHaveText("tell him");
  await expect(page.getByRole("button", { name: "Pause playback" })).toBeVisible();
  await page.getByRole("button", { name: "Pause playback" }).click();
  await expect(page.getByRole("button", { name: "Play playback" })).toBeVisible();
  await page.goBack();
  await page.locator(".home-example").first().click();
  await expect(page.locator("mark")).toHaveText("did you");
  await expect(page.getByRole("button", { name: "Pause playback" })).toBeVisible();
});

test("a native start followed by a pause cancels any pending play command", async ({ page }) => {
  await page.route("https://youglish.com/public/emb/widget.js", route => route.fulfill({
    contentType: "application/javascript",
    body: `
      window.YG = { Widget: class {
        constructor(id, { events }) { this.events = events; }
        fetch() {
          queueMicrotask(() => {
            this.events.onPlayerReady();
            this.events.onVideoChange({ video: "example0001", trackNumber: 0 });
            this.events.onPlayerStateChange({ state: 1 });
            this.events.onPlayerStateChange({ state: 2 });
            document.body.dataset.nativePaused = "true";
          });
        }
        play() { this.events.onPlayerStateChange({ state: 1 }); }
      } };
      window.onYouglishAPIReady();
    `,
  }));
  await page.clock.install();
  await page.goto("/trainer?phrase=tell+me&play=1");
  await expect(page.frameLocator("#youglishWidgetHost iframe").locator("body")).toHaveAttribute("data-native-paused", "true");
  await page.clock.fastForward(2_000);
  await expect(page.locator("#playPauseBtn")).toHaveAttribute("aria-label", "Play playback");
});

test("changing the interface in another tab preserves playback and English captions", async ({ page, context }) => {
  await page.goto("/trainer?phrase=tell+me");
  await expect(page.locator("mark")).toHaveText("tell me");
  const caption = page.locator("#captionText");
  const original = await caption.innerText();
  const play = page.locator("#playPauseBtn");
  await play.click();
  await expect(play).toHaveAccessibleName("Pause playback");

  const settings = await context.newPage();
  await settings.goto("/settings");
  await settings.getByRole("combobox", { name: "Interface language" }).selectOption("ru");
  await expect(play).toHaveAccessibleName("Пауза");
  await expect(page.locator("#watchFullVideoBtn")).toHaveAccessibleName("Сохранить в «Видео»");
  await expect(page.locator("#practiceSettingsButton")).toHaveAccessibleName("Настройки тренажёра");
  await expect(caption).toHaveText(original);
  await settings.getByRole("combobox", { name: "Язык интерфейса" }).selectOption("en");
  await expect(play).toHaveAccessibleName("Pause playback");
  await expect(caption).toHaveText(original);
});

test("guest trainer search prompts for sign-in and keeps the playing phrase", async ({ page, isMobile }) => {
  await page.goto("/trainer?phrase=tell+me&play=1");
  await expect(page.locator("mark")).toHaveText("tell me");
  const url = page.url();
  const search = isMobile ? page.getByRole("button", { name: "Search", exact: true }) : page.locator("#viewerQuery");
  await search.click();
  const dialog = page.getByRole("dialog", { name: "Sign in to continue" });
  await expect(dialog).toBeVisible();
  const login = dialog.getByRole("link", { name: "Sign in with Google" });
  const href = new URL(await login.getAttribute("href") as string, url);
  expect(href.searchParams.get("returnTo")).toBe(new URL(url).pathname + new URL(url).search);
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await expect(page.locator("#viewerQuery")).not.toBeEditable();
  await page.locator("#viewerSearch").evaluate((form: HTMLFormElement) => {
    form.querySelector("input")!.value = "unavailable";
    form.requestSubmit();
  });
  await expect(dialog).toBeVisible();
  await dialog.getByRole("button", { name: "Close" }).click();
  await expect(page.locator("h1")).toHaveText("tell me");
  await expect(page).toHaveURL(url);
  expect(await page.evaluate(() => sessionStorage.getItem("unmumble.pendingSave"))).toBeNull();
});

test("dismissing a guest video prompt cancels a save waiting for its first timestamp", async ({ page }) => {
  await page.goto("/trainer?phrase=relentless");
  await expect(page.locator("mark")).toHaveText("relentless");
  const save = page.getByRole("button", { name: "Save to Videos", exact: true });
  const dialog = page.getByRole("dialog", { name: "Sign in to continue" });
  await save.click();
  await expect(dialog).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(save).toBeEnabled();
  await page.getByRole("button", { name: "Play playback" }).click();
  await expect(page.locator("#captionText")).toContainText("Keep going.");
  await expect(dialog).toBeHidden();
  expect(await page.evaluate(() => sessionStorage.getItem("unmumble.pendingSave"))).toBeNull();
  await save.click();
  await expect(dialog.getByRole("link")).toHaveAttribute("href", /%2Fvideos%3Fsave%3D/);
});
