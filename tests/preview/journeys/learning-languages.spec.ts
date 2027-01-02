import { expect, type Page } from "@playwright/test";
import { GERMAN_CARDS, GERMAN_HOME_SAMPLES } from "../../../lib/catalog/german";
import { test, write, timeZone } from "./fixture";

const course = (page: Page) => page.locator(".course-switch [role=combobox]");

async function changeCourse(page: Page, code: "en" | "de", picker = course(page)) {
  await picker.click();
  await page.getByRole("option", { name: code === "en" ? "English EN" : "Deutsch DE" }).click();
  await expect(course(page)).toHaveAttribute("value", code);
}

async function add(page: Page, word: string) {
  await page.getByRole("searchbox").fill(word);
  return write(page, "POST", "/api/phrases", () =>
    page.getByRole("button", { name: "Add phrase", exact: true }).click());
}

test("English → German → English keeps identical spellings, reviews and translations independent", async ({ app, page }) => {
  await page.goto("/practice");
  await expect(course(page)).toHaveAttribute("value", "en");
  const english = await add(page, "Gift");
  const enTab = await page.context().newPage();
  await enTab.goto("/practice?tab=to_learn");
  await expect(enTab.locator(".phrase-row__text")).toHaveText("Gift");
  await course(page).click();
  await expect(page.getByRole("option", { name: "English EN" })).toHaveAttribute("aria-selected", "true");
  await page.getByRole("option", { name: "Deutsch DE" }).click();
  await expect(course(page)).toHaveAttribute("value", "de");
  await expect(page.getByRole("link", { name: "Library", exact: true })).toBeVisible();
  await expect(page.locator(".phrase-row")).toHaveCount(0);
  const german = await add(page, "Gift");
  expect(german.id).not.toEqual(english.id);
  await expect(page.locator(".phrase-row__text")).toHaveText("Gift");
  await page.locator(".phrase-row").getByRole("button", { name: "Options" }).click();
  await write(page, "PATCH", "/api/phrases", () => page.getByRole("button", { name: "Move to Learning Now" }).click());
  await page.getByRole("tab", { name: /^Review/ }).click();
  await write(page, "POST", "/api/practice-memory", () =>
    page.getByRole("button", { name: "Add to review: Gift" }).click());
  // An English document already open in another tab must still write to English.
  await add(enTab, "present");
  await enTab.locator(".phrase-row__play").first().click();
  await expect(enTab).toHaveURL(/\/trainer\?.*study=en/);
  expect(app.provider.sources).toEqual(["EN", "DE", "EN"]);
  const progress = async (study: string) => {
    const result = await page.request.get("/api/progress", { params: { timeZone, milestones: "2", study } });
    return (await result.json()).personal;
  };
  expect(await progress("de")).toMatchObject({ practice: 1, practicedToday: true });
  expect(await progress("en")).toMatchObject({ practice: 0, practicedToday: false });
  await page.reload();
  await expect(course(page)).toHaveAttribute("value", "de");
  const toLearn = page.getByRole("tab", { name: /^To Learn/ });
  await toLearn.click();
  await changeCourse(page, "en");
  await expect(toLearn).toHaveAttribute("aria-selected", "true");
  await expect(page.locator(".phrase-row__text")).toHaveCount(2);
  await expect(page.getByRole("link", { name: "Library", exact: true })).toBeVisible();
  expect((await page.request.get("/api/phrases?study=fr")).status()).toBe(400);
  expect((await page.request.get("/api/phrases?study=de&study=en")).status()).toBe(400);
});

test("Review stays selected across courses even when one has no words", async ({ page }) => {
  // A tab picked on screen must win over the original deep link.
  await page.goto("/practice?tab=to_learn");
  await add(page, "coffee");
  await page.locator(".phrase-row").getByRole("button", { name: "Options" }).click();
  await write(page, "PATCH", "/api/phrases", () => page.getByRole("button", { name: "Move to Learning Now" }).click());
  const review = page.getByRole("tab", { name: /^Review/ });
  await review.click();
  const word = page.getByRole("button", { name: "Add to review: coffee" });
  await expect(word).toBeVisible();

  await changeCourse(page, "de");
  await expect(page).toHaveURL(url => url.pathname === "/practice");
  await expect(review).toHaveAttribute("aria-selected", "true");
  await expect(page.locator(".repeat-board")).toContainText("Nothing to review yet");
  await expect(word).toHaveCount(0);

  await changeCourse(page, "en");
  await expect(review).toHaveAttribute("aria-selected", "true");
  await expect(word).toBeVisible();
});

test("Videos keeps the current page and only offers the course picker outside playback", async ({ app, page }) => {
  const saved = await page.request.post("/api/videos?study=de", {
    headers: { origin: app.origin },
    data: { videoId: "example0001", originQuery: "Guten Morgen", restoreQuery: "Guten Morgen", restoreAnchorTime: 4 },
  });
  expect(saved.status()).toBe(201);
  await page.goto("/videos");
  await expect(page.getByText("Pick up where you left off", { exact: true })).toBeVisible();
  await changeCourse(page, "de");
  await expect(page).toHaveURL("/videos");
  await page.getByRole("button", { name: "Continue Guten Morgen" }).click();
  await expect(page).toHaveURL(url => url.pathname === "/trainer" && url.searchParams.get("fullVideo") === "1"
    && url.searchParams.get("video") === "example0001" && url.searchParams.get("study") === "de");
  const back = page.locator("#playerControls").getByRole("button", { name: "Back", exact: true });
  await expect(back).toBeVisible();
  await expect(course(page)).toBeHidden();
  await expect(page.getByRole("combobox", { name: "Learning language" })).toHaveCount(0);

  await back.click();
  await expect(page).toHaveURL("/videos");
  await expect(course(page)).toHaveAttribute("value", "de");
  await changeCourse(page, "en");
  await expect(page).toHaveURL("/videos");
  await expect(page.getByText("Pick up where you left off", { exact: true })).toBeVisible();
});

test("both learning language pickers stay in sync without leaving Settings", async ({ page }) => {
  await page.goto("/settings");
  const learning = page.getByRole("main").getByRole("combobox", { name: "Learning language" });
  await expect(learning).toHaveText("English");
  await changeCourse(page, "de");
  await expect(page).toHaveURL("/settings");
  await expect(learning).toHaveText("Deutsch");
  await changeCourse(page, "en", learning);
  await expect(page).toHaveURL("/settings");
  await expect(learning).toHaveText("English");
});

test("chat preferences stay in their course and keep the settings section open", async ({ page }) => {
  await page.goto("/settings?section=chat");
  const level = page.getByRole("combobox", { name: "Language level" });
  const mix = page.getByRole("switch", { name: "Mix in the language I’m learning" });
  await expect(level).toHaveValue("");
  await changeCourse(page, "de");
  await expect(page).toHaveURL("/settings?section=chat");
  await level.selectOption("B1");
  await expect(course(page)).toBeEnabled();
  await mix.click();
  await expect(page.locator("output.settings-saved")).toBeVisible();

  await changeCourse(page, "en");
  await expect(level).toHaveValue("");
  await expect(mix).toBeChecked();
  await changeCourse(page, "de");
  await expect(level).toHaveValue("B1");
  await expect(mix).not.toBeChecked();
});

test("German settings keep native language options usable while the translation catalog is offline", async ({ page }) => {
  const url = "/api/settings/native-language?study=de";
  await page.addInitScript(() => localStorage.setItem("unmumble.study", "de"));
  const request = page.waitForResponse(r => r.url().endsWith(url));
  await page.goto("/settings");
  const response = await request;
  expect(response.ok()).toBe(true);
  const { languages } = await response.json() as { languages: { code: string; speechOnly?: boolean }[] };
  expect(languages.some(language => language.code === "en-US")).toBe(true);
  expect(languages.some(language => language.code === "de")).toBe(false);
  expect(languages.find(language => language.code === "ru")).toBeDefined();
  expect(languages.some(language => language.speechOnly)).toBe(false);
  const save = (nativeLanguage: string) => page.request.put(url, {
    headers: { Origin: new URL(response.url()).origin }, data: { nativeLanguage },
  });
  expect((await save("de")).status()).toBe(400);
  expect((await save("en-US")).ok()).toBe(true);
});

test("deep links keep the right course when navigating back to practice without changing other tabs", async ({ app, page }) => {
  const created = await page.request.post("/api/ai/chats?study=de", { headers: { origin: app.origin }, data: {} });
  expect(created.status()).toBe(201);
  const { chat } = await created.json();
  await page.goto(`/chat?chat=${chat.id}&study=de`);
  await expect(page.getByLabel(/^Conversation:/)).toBeVisible();
  await expect(course(page)).toHaveAttribute("value", "de");
  await expect(page).toHaveURL(new RegExp(`chat=${chat.id}&study=de`));
  await page.goto("/practice");
  await expect(course(page)).toHaveAttribute("value", "de");
  await page.goto("/trainer?phrase=hello&study=en");
  await page.locator(".site-primary-links a[href='/practice']").click();
  await expect(course(page)).toHaveAttribute("value", "en");
  await page.goto("/trainer?phrase=Hallo&study=de");
  await page.locator(".site-primary-links a[href='/practice']").click();
  await expect(course(page)).toHaveAttribute("value", "de");
  const other = await page.context().newPage();
  await other.goto("/practice");
  await expect(course(other)).toHaveAttribute("value", "en");
});

test("switching in Chat loads the target course thread and keeps Progress open too", async ({ app, page }) => {
  const ids = new Map<string, string>();
  for (const code of ["en", "de"]) {
    const created = await page.request.post("/api/ai/chats?study=" + code, { headers: { origin: app.origin }, data: {} });
    expect(created.status()).toBe(201);
    ids.set(code, (await created.json()).chat.id);
  }
  await page.goto("/chat");
  await expect(page).toHaveURL(url => url.searchParams.get("chat") === ids.get("en"));
  for (const code of ["de", "en"] as const) {
    await changeCourse(page, code);
    await expect(page).toHaveURL(url => url.pathname === "/chat" && url.searchParams.get("chat") === ids.get(code)
      && url.searchParams.get("study") === code);
  }
  await page.goto("/progress");
  await changeCourse(page, "de");
  await expect(page).toHaveURL("/progress");
});

test("the German home samples belong to Library and a saved phrase stays in German Practice", async ({ page }) => {
  await page.goto("/practice");
  await changeCourse(page, "de");
  const errors: string[] = [];
  page.on("pageerror", error => errors.push(error.message));
  await page.goto("/");
  const samples = page.locator(".home-example");
  await expect(samples.first()).toBeVisible();
  await expect(samples.locator("strong")).toHaveText(GERMAN_HOME_SAMPLES.map(item => item.phrase));
  await page.locator('.home-actions a[href="/library"]').click();
  await expect(page.locator(".phrase-row__text")).toHaveText(GERMAN_CARDS.map(item => item.text));
  await expect(page.locator(".library-formats")).toHaveCount(0);
  expect(errors).toEqual([]);
  await page.getByRole("searchbox").fill("SPÄTER");
  await expect(page.locator(".phrase-row__text")).toHaveText("Bis später");
  await expect(page.getByRole("button", { name: "Listen to “Bis später”" })).toBeVisible();
  const result = await write(page, "PATCH", "/api/phrases", () =>
    page.getByRole("button", { name: "Add to Learn" }).click());
  expect(result.status).toBe("to_learn");
  await page.goto("/practice?tab=to_learn");
  await expect(page.locator(".phrase-row__text")).toHaveText("Bis später");
  await page.locator(".phrase-row__play").first().click();
  await expect(page).toHaveURL(/\/trainer\?.*study=de/);
  await expect(page.locator("#viewerPhrase")).toHaveText("Bis später");
  await page.goto("/library");
  await changeCourse(page, "en");
  await expect(page).toHaveURL("/library");
  await expect(page.locator(".library-formats")).toBeVisible();
  await expect(page.locator(".phrase-row__text").first()).toBeVisible();
  await expect(page.getByText("Bis später", { exact: true })).toHaveCount(0);
});

test("guests can browse both courses and retain their choice without unlocking saves", async ({ page, context }) => {
  const session = await context.cookies();
  await context.clearCookies();
  const personal: string[] = [];
  context.on("request", r => {
    if (/^\/api\/(phrases|videos|practice-memory|examples)\b/.test(new URL(r.url()).pathname)) personal.push(r.url());
  });
  await page.goto("/");
  await expect(course(page)).toHaveAttribute("value", "en");
  await expect(page.locator(".home-example strong").first()).toHaveText("did you");
  await changeCourse(page, "de");
  await expect(page.locator('.home-example strong[lang="de"]')).toHaveText(GERMAN_HOME_SAMPLES.map(item => item.phrase));
  await expect(page).toHaveURL("/");
  await page.reload();
  await expect(course(page)).toHaveAttribute("value", "de");
  await expect(page.locator(".site-account-link")).toBeVisible();
  const other = await context.newPage();
  await other.goto("/library");
  await expect(other.locator(".phrase-row__text")).toHaveText(GERMAN_CARDS.map(item => item.text));
  await changeCourse(other, "en");
  await expect(other.locator(".library-formats")).toBeVisible();
  await expect(other).toHaveURL("/library");
  expect(await other.evaluate(() => localStorage.getItem("unmumble.study"))).toBe("en");
  await page.locator('.home-actions a[href="/library"]').click();
  await expect(page.locator(".phrase-row__text")).toHaveText(GERMAN_CARDS.map(item => item.text));
  await page.getByRole("button", { name: "Add to Learn" }).first().click();
  const main = page.getByRole("main");
  const login = main.getByRole("link", { name: "Sign in with Google" });
  await expect(login).toHaveAttribute("href", /^\/sign-in\?returnTo=%2Fpractice%3Fsave%3D.*&study=de$/);
  await expect(main).toContainText(GERMAN_CARDS[0].text);
  expect(personal).toEqual([]);

  // Restore the local learner at the same return URL used by Google.
  const back = new URL(await login.getAttribute("href") as string, page.url()).searchParams.get("returnTo");
  await context.addCookies(session);
  await page.goto(back + "&signedIn=1");
  await expect(page.locator(".phrase-row__text")).toHaveText(GERMAN_CARDS[0].text);
  await expect(course(page)).toHaveAttribute("value", "de");
  expect(personal.every(url => new URL(url).searchParams.get("study") === "de")).toBe(true);
  await page.goto("/library");
  const saved = page.locator(".phrase-row").filter({ hasText: GERMAN_CARDS[0].text });
  await expect(saved.getByRole("button", { name: "Remove from Practice" })).toBeVisible();
  await page.goto("/logout");
  await expect(page).toHaveURL("/");
  await expect(page.locator(".site-account-link")).toBeVisible();
  await expect(course(page)).toHaveAttribute("value", "de");
  expect(await page.evaluate(() => localStorage.getItem("unmumble.study"))).toBe("en");
});

test("signing in after a guest course switch returns to the chosen Review tab", async ({ page, context }) => {
  const session = await context.cookies();
  await context.clearCookies();
  await page.goto("/practice");
  await page.getByRole("tab", { name: /^Review/ }).click();
  await changeCourse(page, "de");
  const login = page.getByRole("main").getByRole("link", { name: "Sign in with Google" });
  await expect(login).toHaveAttribute("href", "/sign-in?returnTo=%2Fpractice%3Ftab%3Dreview&study=de");
  const back = new URL(await login.getAttribute("href") as string, page.url()).searchParams.get("returnTo");
  await context.addCookies(session);
  await page.goto(back + "&signedIn=1");
  await expect(page.locator(".repeat-board")).toContainText("Nothing to review yet");
  await expect(page).toHaveURL("/practice?tab=review");
  await expect(course(page)).toHaveAttribute("value", "de");
  await expect(page.getByRole("tab", { name: /^Review/ })).toHaveAttribute("aria-selected", "true");
});
