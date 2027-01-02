import { expect, test, type Page } from "@playwright/test";
import { stubAccount, stubPracticeSession } from "./helpers/account";
import { stubCatalog } from "./helpers/catalog";
import { makeReviewBoard } from "./helpers/review";

test.use({ timezoneId: "Europe/Zagreb" });

type RecordedSpeech = SpeechSynthesis & {
  calls: string[];
  spoken: SpeechSynthesisUtterance[];
};

async function mockSpeech(page: Page, withVoices = true) {
  await page.addInitScript(available => {
    const calls: string[] = [];
    const spoken: SpeechSynthesisUtterance[] = [];
    Object.defineProperty(window, "SpeechSynthesisUtterance", {
      value: class {
        constructor(public text: string) {}
      },
    });
    Object.defineProperty(window, "speechSynthesis", {
      value: {
        calls,
        spoken,
        getVoices: () => available ? [
          { name: "German", lang: "de-DE", default: true },
          { name: "Google US English", lang: "en-US" },
        ] : [],
        speak(utterance: SpeechSynthesisUtterance) {
          calls.push([utterance.text, utterance.lang, utterance.voice?.name].join("|"));
          spoken.push(utterance);
        },
        cancel() { calls.push("cancel"); },
      },
    });
  }, withVoices);
  return () => page.evaluate(() => (window.speechSynthesis as RecordedSpeech).calls);
}

async function capturePlayback(page: Page, query = "") {
  const writes: unknown[] = [];
  await page.route("**/api/progress/playback" + query, route => {
    expect(route.request().method()).toBe("POST");
    writes.push(route.request().postDataJSON());
    // A failed progress write must not interrupt pronunciation.
    return route.abort();
  });
  return writes;
}

async function signalSpeech(page: Page, index: number, ...events: ("onstart" | "onend")[]) {
  await page.evaluate(({ index, events }) => {
    const utterance = (window.speechSynthesis as RecordedSpeech).spoken[index];
    for (const event of events) utterance[event]?.({} as SpeechSynthesisEvent);
  }, { index, events });
}

test("German Practice reads the source term and credits only the active language", async ({ page }) => {
  const calls = await mockSpeech(page);
  const writes = await capturePlayback(page, "?study=de");
  await page.addInitScript(() => localStorage.setItem("unmumble.study", "de"));
  const user = { id: "learner" };
  await stubPracticeSession(page, user);
  const phrases = [{
    id: "de-one", text: "überraschen", translation: "удивить", context: "",
    sourceType: "custom", status: "to_learn", analysis: null,
  }];
  await page.route("**/api/phrases?study=de", route => route.fulfill({ json: { user, phrases } }));
  await page.goto("/practice?tab=to_learn");
  const button = page.getByRole("button", { name: "Listen to “überraschen”" });
  await button.click();
  expect(await calls()).toEqual(["überraschen|de-DE|German"]);
  await signalSpeech(page, 0, "onstart", "onend");
  await expect(button).toBeVisible();
  await expect.poll(() => writes).toEqual([{ accountId: user.id, timeZone: "Europe/Zagreb", phraseId: "de-one" }]);
});

test("Practice pronounces just the term, switches instantly and stops on a second tap", async ({ page, isMobile }) => {
  const calls = await mockSpeech(page);
  const writes = await capturePlayback(page);
  const user = { id: "learner", email: "practice@example.com", name: "Learner" };
  const phrases = [
    { id: "one", text: "snap", translation: "щёлкать", context: "She snapped her fingers." },
    { id: "two", text: "catch up", translation: "наверстать", context: "" },
  ].map(item => ({ ...item, sourceType: "custom", status: "learning_now", analysis: null }));
  await stubPracticeSession(page, user);
  await page.route("**/api/phrases", route => route.fulfill({ json: { user, phrases } }));
  const requests: string[] = [];
  page.on("request", request => {
    if (/youglish\.com|\/trainer\b/.test(request.url())) requests.push(request.url());
  });
  if (isMobile) await page.setViewportSize({ width: 320, height: 720 });
  await page.goto("/practice");
  const snap = page.getByRole("button", { name: "Listen to “snap”" });
  if (isMobile) await snap.tap();
  else await snap.press("Enter");
  await expect(page.getByRole("button", { name: "Stop reading “snap”" })).toBeVisible();
  await page.getByRole("button", { name: "Listen to “catch up”" }).click();
  await page.evaluate(() => {
    const previous = (window.speechSynthesis as RecordedSpeech).spoken[0];
    previous.onstart?.({} as SpeechSynthesisEvent);
    previous.onend?.({} as SpeechSynthesisEvent);
    previous.onerror?.({ error: "canceled" } as SpeechSynthesisErrorEvent);
  });
  await expect(snap).toBeVisible();
  expect(writes).toEqual([]);
  await signalSpeech(page, 1, "onstart");
  await expect.poll(() => writes).toEqual([{ accountId: user.id, timeZone: "Europe/Zagreb", phraseId: "two" }]);
  await expect(page.locator(".phrase-speech-error")).toHaveCount(0);
  await page.getByRole("button", { name: "Stop reading “catch up”" }).click();
  expect(await calls()).toEqual(["snap|en-US|Google US English", "cancel", "catch up|en-US|Google US English", "cancel"]);
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(page).toHaveURL(/\/practice$/);
  expect(requests).toEqual([]);
  await snap.click();
  await page.getByRole("tab", { name: /To Learn/ }).click();
  await expect.poll(calls).toHaveLength(6);
  expect((await calls()).slice(-2)).toEqual(["snap|en-US|Google US English", "cancel"]);
  await page.getByRole("tab", { name: /Learning Now/ }).click();
  await page.locator(".phrase-row__text").first().click();
  await expect(page.getByRole("dialog", { name: "Edit phrase" })).toBeVisible();
  expect(writes).toHaveLength(1);
});

test("Library credits a voice with only a successful end event and never counts a single play twice", async ({ page }) => {
  await mockSpeech(page);
  await stubAccount(page);
  const writes = await capturePlayback(page);
  await page.goto("/library");
  const listen = page.getByRole("button", { name: "Listen to “tell him”" });
  await listen.click();
  await page.evaluate(() => {
    (window.speechSynthesis as RecordedSpeech).spoken[0].onerror?.({ error: "synthesis-failed" } as SpeechSynthesisErrorEvent);
  });
  await expect(listen).toBeVisible();
  expect(writes).toEqual([]);
  await listen.click();
  await signalSpeech(page, 1, "onend");
  await expect.poll(() => writes).toEqual([{ accountId: "learner", timeZone: "Europe/Zagreb", phraseId: "fixture-atom-1" }]);
  await page.getByRole("button", { name: "Listen to “a couple of”" }).click();
  await signalSpeech(page, 2, "onstart", "onend");
  await expect.poll(() => writes).toHaveLength(2);
  await expect(page.locator(".phrase-speech-error")).toHaveCount(0);
  expect(writes[1]).toMatchObject({ phraseId: "fixture-atom-2" });
});

test("Library speaks plain text before voices load and recovers after a synthesis error", async ({ page }) => {
  const calls = await mockSpeech(page, false);
  await stubCatalog(page);
  await page.goto("/library");
  const listen = page.getByRole("button", { name: "Listen to “a couple of”" });
  await listen.click();
  expect(await calls()).toEqual(["a couple of|en-US|"]);
  await page.evaluate(() => {
    const utterance = (window.speechSynthesis as RecordedSpeech).spoken[0];
    utterance.onerror?.({ error: "synthesis-failed" } as SpeechSynthesisErrorEvent);
  });
  await expect(page.getByText("Couldn’t play the pronunciation. Try again.")).toBeVisible();
  await listen.click();
  await page.evaluate(() => {
    const utterance = (window.speechSynthesis as RecordedSpeech).spoken[1];
    utterance.onend?.({} as SpeechSynthesisEvent);
  });
  await expect(listen).toBeVisible();
  await expect(page.locator(".phrase-speech-error")).toHaveCount(0);
  await expect(page.locator(".phrase-row__added")).toHaveCount(0);
  await expect(page).toHaveURL(/\/library$/);
});

test("browsers without speech keep their trainer controls", async ({ page }) => {
  await page.addInitScript(() => Object.defineProperty(window, "speechSynthesis", { value: undefined }));
  await stubCatalog(page);
  await page.goto("/library");
  await expect(page.getByRole("button", { name: "Open in trainer" }).first()).toBeVisible();
  await expect(page.locator(".phrase-row__speak")).toHaveCount(0);
});

test("Library still opens when the browser blocks access to the speech constructor", async ({ page }) => {
  await page.addInitScript(() => Object.defineProperty(window, "SpeechSynthesisUtterance", {
    get() { throw new DOMException("Speech is unavailable", "NotAllowedError"); },
  }));
  await stubCatalog(page);
  await page.goto("/library");
  await expect(page.getByRole("button", { name: "Open in trainer" }).first()).toBeVisible();
  await expect(page.locator(".phrase-row__speak")).toHaveCount(0);
});

const reviewBoard = makeReviewBoard({ problematic: [] });

async function stubReviewAccount(page: Page, id = "learner") {
  const user = { id, email: "practice@example.com", name: "Learner" };
  const phrases = [
    { id: "one", text: "snap", translation: "щёлкать", context: "", sourceType: "custom", status: "learning_now", analysis: null },
  ];
  await page.route("**/api/session", route => route.fulfill({ json: { user } }));
  await page.route("**/api/phrases", route => route.fulfill({ json: { user, phrases } }));
  await page.route(/^https?:\/\/[^/]+\/api\/practice-memory(?:\?.*)?$/, route => route.fulfill({ json: reviewBoard }));
}

test("shared demo pronunciation stays out of account progress", async ({ page }) => {
  await mockSpeech(page);
  await stubReviewAccount(page, "demo:play-shared");
  const writes = await capturePlayback(page);
  await page.goto("/practice");
  const listen = page.getByRole("button", { name: "Listen to “snap”" });
  await listen.click();
  await signalSpeech(page, 0, "onstart", "onend");
  await expect(listen).toBeVisible();
  expect(writes).toEqual([]);
});

test("Review tab pronounces just the term, cancels across tab switches and recovers after errors", async ({ page, isMobile }) => {
  const calls = await mockSpeech(page);
  await stubReviewAccount(page);
  const requests: string[] = [];
  page.on("request", request => {
    if (/youglish\.com|\/trainer\b/.test(request.url())) requests.push(request.url());
  });
  if (isMobile) await page.setViewportSize({ width: 320, height: 720 });
  await page.goto("/practice");

  await page.getByRole("button", { name: "Listen to “snap”" }).click();
  await page.getByRole("tab", { name: /Review/ }).click();
  await expect(page.locator(".repeat-due").getByRole("heading")).toContainText("Review today");
  await expect.poll(calls).toEqual(["snap|en-US|Google US English", "cancel"]);

  const runInto = page.getByRole("button", { name: "Listen to “run into”" });
  if (isMobile) await runInto.tap();
  else await runInto.press("Enter");
  await expect(page.getByRole("button", { name: "Stop reading “run into”" })).toBeVisible();

  await page.locator(".repeat-upcoming").getByRole("button", { name: /^Upcoming/ }).click();
  const figureOut = page.getByRole("button", { name: "Listen to “figure out”" });
  await figureOut.click();
  await page.evaluate(() => {
    const previous = (window.speechSynthesis as RecordedSpeech).spoken[1];
    previous.onerror?.({ error: "canceled" } as SpeechSynthesisErrorEvent);
  });
  await expect(runInto).toBeVisible();
  await expect(page.locator(".phrase-speech-error")).toHaveCount(0);

  await page.evaluate(() => {
    const utterance = (window.speechSynthesis as RecordedSpeech).spoken[2];
    utterance.onerror?.({ error: "synthesis-failed" } as SpeechSynthesisErrorEvent);
  });
  await expect(page.getByText("Couldn’t play the pronunciation. Try again.")).toBeVisible();

  await figureOut.click();
  await expect(page.getByRole("button", { name: "Stop reading “figure out”" })).toBeVisible();
  await expect(page.locator(".phrase-speech-error")).toHaveCount(0);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);

  await page.getByRole("tab", { name: /Learning Now/ }).click();
  await expect.poll(calls).toEqual([
    "snap|en-US|Google US English",
    "cancel",
    "run into|en-US|Google US English",
    "cancel",
    "figure out|en-US|Google US English",
    "figure out|en-US|Google US English",
    "cancel",
  ]);
  await expect(page).toHaveURL(/\/practice$/);
  expect(requests).toEqual([]);
});

test("Review tab keeps trainer links when speech synthesis is unavailable", async ({ page }) => {
  await page.addInitScript(() => Object.defineProperty(window, "speechSynthesis", { value: undefined }));
  await stubReviewAccount(page);
  await page.goto("/practice");
  await page.getByRole("tab", { name: /Review/ }).click();
  await expect(page.locator(".repeat-row[data-phrase-id='p-due'] a.repeat-row__play")).toBeVisible();
  await expect(page.locator(".phrase-row__speak")).toHaveCount(0);
});

test("guests can listen on each Practice tab without saving a card or passing a demo ID", async ({ page, isMobile }) => {
  const calls = await mockSpeech(page);
  const writes = await capturePlayback(page);
  await page.route("**/api/session", route => route.fulfill({ json: { user: null } }));
  await page.route("https://youglish.com/**", route => route.abort());
  await page.goto("/practice");
  for (const [tab, phrase] of [["To Learn", "look forward to"], ["Learning Now", "figure out"], ["Learned", "run into"], ["Review", "put off"]]) {
    await page.getByRole("tab", { name: tab, exact: true }).click();
    const sample = page.locator(".guest-preview__sample");
    const listen = sample.getByRole("button", { name: `Listen to “${phrase}”` });
    if (isMobile) await listen.tap();
    else await listen.press("Enter");
    await signalSpeech(page, 0, "onstart");
    expect((await calls()).at(-1)).toBe(phrase + "|en-US|Google US English");
    await sample.getByRole("button", { name: `Stop reading “${phrase}”` }).click();
    expect((await calls()).at(-1)).toBe("cancel");
    const play = sample.getByRole("link", { name: "Open in trainer: " + phrase });
    const target = new URL(await play.getAttribute("href") as string, page.url());
    expect(target.pathname).toBe("/trainer");
    expect(target.searchParams.get("phrase")).toBe(phrase);
    expect(target.searchParams.get("play")).toBe("1");
    expect(target.searchParams.has("phraseId")).toBe(false);
    await play.click();
    await expect(page.locator("#viewerPhrase")).toHaveText(phrase);
    await page.goBack();
    await expect(page.getByRole("tab", { name: tab, exact: true })).toHaveAttribute("aria-selected", "true");
  }
  expect(await page.evaluate(() => localStorage.getItem("unmumble-guest-library-v1"))).toBeNull();
  expect(writes).toEqual([]);
});
