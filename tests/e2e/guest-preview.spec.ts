import { expect, test } from "@playwright/test";
import { stubCatalog } from "./helpers/catalog";

const key = "unmumble-guest-library-v1";
const previous = JSON.stringify({
  version: 2,
  customPhrases: [{ id: "local", text: "private phrase", status: "learning_now" }],
  savedVideos: [{ id: "video", videoId: "example0001", originQuery: "private video", restoreQuery: "hi", restoreAnchorTime: 3 }],
});

test("guests can switch all Practice tabs and preview Videos without touching saved data", async ({ page }) => {
  const personal: string[] = [];
  await page.addInitScript(({key, previous}) => localStorage.setItem(key, previous), {key, previous});
  await page.route("**/api/session", route => route.fulfill({ json: { studyLanguages: ["en", "de"], user: null } }));
  page.on("request", r => {
    if (/\/api\/(phrases|practice-memory|videos|catalog|examples)\b/.test(r.url())) personal.push(r.url());
  });
  await page.goto("/practice");
  const main = page.getByRole("main");
  const login = main.getByRole("link", { name: "Sign in with Google" });
  await expect(login).toHaveAttribute("href", "/sign-in?returnTo=%2Fpractice");
  const card = main.locator(".guest-preview__login");
  const views = new Set<string>();
  for (const name of ["To Learn", "Learning Now", "Learned", "Review"]) {
    const tab = page.getByRole("tab", { name, exact: true });
    await tab.click();
    await expect(tab).toHaveAttribute("aria-selected", "true");
    await expect(card.getByRole("heading", { name: "Sign in to get started" })).toBeVisible();
    await expect(card.getByRole("link", { name: "Sign in with Google" })).toBeVisible();
    await expect(main.getByRole("searchbox")).toHaveCount(0);
    await expect(main.locator("[data-practice-id],.library-format-count")).toHaveCount(0);
    await expect(main).not.toContainText("private phrase");
    const sample = main.locator(".guest-preview__sample");
    await expect(sample.getByRole("link", { name: /Open in trainer/ })).toHaveCount(3);
    await expect(sample.getByRole("button", { name: /^(?!Listen to )/ })).toHaveCount(0);
    if (name === "Review") {
      const due = sample.locator(".repeat-due");
      await expect(due.locator(".practice-time-group__toggle")).toHaveAttribute("aria-expanded", "true");
      await expect(due.locator(".practice-time-group__heading")).toHaveCSS("position", "static");
      await expect(due.locator(".practice-time-group__title")).toHaveText("Review today");
      await expect(due.locator(".phrase-row__text")).toHaveText(["put off", "run into", "figure out"]);
      await expect(due.locator(".repeat-row__flag")).toHaveText("Struggling");
      await expect(sample.locator(".repeat-upcoming .practice-time-group__toggle")).toHaveAttribute("aria-expanded", "false");
      await expect(sample.locator(".repeat-upcoming .practice-time-group__count")).toHaveText("2");
      const action = due.locator(".repeat-link-btn").first();
      const bounds = (await action.boundingBox())!;
      await page.mouse.click(bounds.x + 5, bounds.y + 5);
      await expect(due.locator(".repeat-row__answer")).toHaveCount(0);
    } else {
      await expect(sample.locator(".preview-word")).toHaveCount(3);
      await sample.locator(".preview-word > svg").first().click();
      await expect(page.getByRole("dialog")).toHaveCount(0);
      await expect(page.getByRole("menu")).toHaveCount(0);
    }
    views.add(await sample.innerText());
  }
  expect(views.size).toBe(4);
  await page.goto("/videos");
  await expect(login).toHaveAttribute("href", "/sign-in?returnTo=%2Fvideos");
  await expect(card.getByRole("heading", { name: "Sign in to get started" })).toBeVisible();
  await expect(main.locator(".guest-preview__sample")).toHaveAttribute("inert", "");
  await expect(main).not.toContainText("private video");
  await expect(main.getByRole("button")).toHaveCount(0);
  expect(await page.evaluate(key => localStorage.getItem(key), key)).toBe(previous);
  await page.goto("/trainer?fullVideo=1&video=example0001&query=hi&restoreQuery=hi&restoreAnchorTime=4");
  await expect(page).toHaveURL(/\/videos$/);
  await expect(login).toBeVisible();
  expect(await page.evaluate(() => localStorage.getItem("unmumble-guest-review-v1"))).toBeNull();
  expect(personal).toEqual([]);
});

test("German guest previews use public German links and keep personal data behind sign-in", async ({ page }) => {
  const personal: string[] = [];
  await page.route("**/api/session", route => route.fulfill({ json: { studyLanguages: ["en", "de"], user: null } }));
  page.on("request", r => {
    if (/\/api\/(phrases|practice-memory|videos|catalog|examples|ai|progress)\b/.test(r.url())) personal.push(r.url());
  });
  await page.addInitScript(() => {
    localStorage.setItem("unmumble.study", "de");
    sessionStorage.setItem("unmumble.pendingSave:de", JSON.stringify({
      id: "selected", destination: "/practice", expires: Date.now() + 60_000, payload: { text: "Wie geht es dir" },
    }));
  });
  await page.goto("/practice?save=selected");
  const sample = page.locator(".guest-preview__sample");
  await expect(page.locator('.guest-preview__login p[lang="de"]')).toHaveText("Wie geht es dir");
  for (const [tab, first] of [
    ["To Learn", "Bis später"], ["Learning Now", "Vielen Dank"], ["Learned", "Guten Morgen"], ["Review", "Ich weiß nicht"],
  ]) {
    await page.getByRole("tab", { name: tab, exact: true }).click();
    const links = sample.locator(".phrase-row__play");
    await expect(links).toHaveCount(3);
    await expect(links.first()).toHaveAttribute("href", "/trainer?phrase=" + encodeURIComponent(first) + "&play=1&study=de");
    await expect(sample.locator('a[href$="study=de"]:not([href*="phraseId"])')).toHaveCount(3);
    await expect(sample.getByRole("button", { name: /^(?!Listen to )/ })).toHaveCount(0);
  }
  await expect(sample.locator(".repeat-upcoming .practice-time-group__count")).toHaveText("2");
  await page.goto("/videos");
  await expect(sample).toHaveAttribute("inert", "");
  await expect(sample.locator('.watch-copy strong[lang="de"]')).toHaveText(["Guten Morgen", "Vielen Dank", "Ich weiß nicht"]);
  await page.goto("/chat");
  await page.getByRole("button", { name: "Ich weiß nicht" }).click();
  await expect(page.locator(".sample-reply mark")).toHaveText("Ich weiß nicht");
  await expect(page.locator(".sample-reply a")).toHaveAttribute("href", "/trainer?phrase=Ich%20wei%C3%9F%20nicht&play=1&study=de");
  await expect(page.getByRole("main").getByRole("textbox")).toHaveCount(0);
  await expect(page.locator(".guest-preview__login a")).toBeVisible();
  expect(await page.evaluate(() => localStorage.getItem("unmumble-guest-review-v1"))).toBeNull();
  expect(personal).toEqual([]);
});

test("AI Chat shows one shared sign-in card below the example and returns to the current chat", async ({ page }) => {
  await page.route("**/api/session", route => route.fulfill({ json: { user: null } }));
  await page.goto("/chat?example=1");
  const main = page.getByRole("main");
  const card = main.locator(".guest-preview__login");
  await expect(card.getByRole("heading", { name: "Sign in to get started" })).toBeVisible();
  await expect(main.getByRole("link", { name: "Sign in with Google" })).toHaveCount(1);
  await expect(card.getByRole("link")).toHaveAttribute("href", "/sign-in?returnTo=%2Fchat%3Fexample%3D1");
  await main.getByRole("button", { name: "I was gonna" }).click();
  await expect(main.getByText("What does “I was gonna” mean?")).toBeVisible();
  await expect(main.getByRole("link", { name: /Listen/ })).toHaveAttribute("href", /phrase=I%20was%20gonna/);
  await expect(main.getByRole("textbox")).toHaveCount(0);
});

test("adding from the public Library waits for login and saves only the chosen phrase once", async ({ page }) => {
  await stubCatalog(page);
  let signedIn = false;
  const posts: unknown[] = [];
  const user = { id: "new-user" };
  await page.route("**/api/session", route => route.fulfill({ json: { user: signedIn ? user : null } }));
  await page.route("**/api/phrases", route => {
    if (route.request().method() === "POST") {
      posts.push(route.request().postDataJSON());
      return route.fulfill({ json: { id: "a1", status: "to_learn", created: true } });
    }
    return route.fulfill({ json: { user, phrases: posts.length
      ? [{ id: "a1", status: "to_learn", text: "tell him", sourceType: "custom" }] : [] } });
  });
  await page.route("**/api/practice-memory**", route => route.fulfill({ json: { dueToday: [] } }));
  await page.goto("/library");
  await page.getByRole("button", { name: "Add to Learn" }).first().click();
  const main = page.getByRole("main");
  const login = main.getByRole("link", { name: "Sign in with Google" });
  await expect(login).toBeVisible();
  await expect(main).toContainText("tell him");
  expect(posts).toEqual([]);
  expect(await page.evaluate(key => localStorage.getItem(key), key)).toBeNull();
  const url = new URL(await login.getAttribute("href") as string, page.url());
  const back = new URL(url.searchParams.get("returnTo") as string, page.url());
  expect(back.pathname).toBe("/practice");
  expect(decodeURIComponent(back.href)).not.toContain("tell him");
  signedIn = true;
  back.searchParams.set("signedIn", "1");
  await page.goto(back.href);
  await expect(page.locator(".phrase-row__text")).toHaveText("tell him");
  await page.reload();
  await expect(page.locator(".phrase-row__text")).toHaveText("tell him");
  expect(posts).toEqual([{ text: "tell him" }]);
});

test("returning to an existing phrase preserves its queue and shows Already saved", async ({ page }) => {
  const user = { id: "returning" };
  const phrase = { id: "known", text: "put off", status: "learnt", sourceType: "custom" };
  await page.route("**/api/session", route => route.fulfill({ json: { user } }));
  await page.route("**/api/phrases", route => route.fulfill({
    json: route.request().method() === "POST" ? { ...phrase, created: false } : { user, phrases: [phrase] },
  }));
  await page.route("**/api/practice-memory**", route => route.fulfill({ json: { dueToday: [] } }));
  await page.addInitScript(() => sessionStorage.setItem("unmumble.pendingSave", JSON.stringify({
    id: "phrase", destination: "/practice", expires: Date.now() + 60_000, payload: { text: "put off" },
  })));
  await page.goto("/practice?save=phrase&signedIn=1");
  await expect(page.getByRole("tab", { name: /Learned/ })).toHaveAttribute("aria-selected", "true");
  await expect(page.locator(".phrase-row__text")).toHaveText("put off");
  await expect(page.locator(".workspace-notices")).toContainText("Already saved");
});

test("expired selections are discarded with feedback and never written to an account", async ({ page }) => {
  const user = { id: "returning" };
  const writes: string[] = [];
  await page.route("**/api/**", route => {
    if (route.request().method() !== "GET") writes.push(route.request().url());
    return route.fulfill({ json: { user, phrases: [], videos: [], dueToday: [] } });
  });
  await page.addInitScript(() => sessionStorage.setItem("unmumble.pendingSave", JSON.stringify({
    id: "expired", destination: location.pathname, expires: Date.now() - 1,
    payload: location.pathname === "/practice" ? { text: "late" } : { originQuery: "late", videoId: "example0001" },
  })));
  for (const path of ["/practice", "/videos"]) {
    await page.goto(path + "?save=expired&signedIn=1");
    await expect(page.getByRole("alert")).toContainText("Select it again");
    await expect(page).toHaveURL(path);
    expect(await page.evaluate(() => sessionStorage.getItem("unmumble.pendingSave"))).toBeNull();
  }
  expect(writes).toEqual([]);
});

test("a video draft survives a different return URL and is saved once with playback position", async ({ page }) => {
  const user = { id: "learner" };
  const video = { videoId: "example0001", originQuery: "put off", restoreQuery: "put off", restoreAnchorTime: 42,
    language: "english", progress: { seconds: 48, captionId: "clip", captionText: "put off" } };
  const posts: unknown[] = [];
  await page.route("**/api/session", route => route.fulfill({ json: { user } }));
  await page.route("**/api/videos", route => {
    if (route.request().method() === "POST") posts.push(route.request().postDataJSON());
    return route.fulfill({ json: { videos: [] } });
  });
  await page.addInitScript(payload => {
    if (location.search === "?save=other") sessionStorage.setItem("unmumble.pendingSave", JSON.stringify({
      id: "video", destination: "/videos", expires: Date.now() + 60_000, payload,
    }));
  }, video);
  await page.goto("/videos?save=other");
  await expect(page.locator(".preview-label")).toHaveCount(0);
  await expect(page.locator("main")).toContainText("Pick up where you left off");
  expect(posts).toEqual([]);
  await page.goto("/videos?save=video&signedIn=1");
  await expect(page).toHaveURL("/videos");
  await expect.poll(() => posts).toEqual([video]);
  await page.reload();
  await expect(page.locator("main")).toContainText("Pick up where you left off");
  expect(await page.evaluate(() => sessionStorage.getItem("unmumble.pendingSave"))).toBeNull();
  expect(posts).toEqual([video]);
});
