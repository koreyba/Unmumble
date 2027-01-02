import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync, existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { chromium } from "@playwright/test";
import { makeReviewBoard } from "../../tests/e2e/helpers/review.ts";
import { catalogFixture } from "../../tests/e2e/helpers/catalog.ts";
import { buildProgress, DEFAULT_GOAL } from "../../lib/progress/model.ts";
import { chatDetail, chatMessage, mockAuthenticatedChat } from "../../tests/e2e/helpers/chat.ts";
import { monitor, testMedia } from "./media.mjs";
import { scheme } from "../scripts/target.mjs";

const www = fileURLToPath(new URL("../www/", import.meta.url));
// Library starts on single sounds and offers whole phrases on the next tab.
const [single, pair] = catalogFixture;
const cards = [single, { ...pair, analysis: { ...pair.analysis, kind: "stack", rank: 1 } }];

async function phone(t, locale = "en-US") {
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 375, height: 740 }, locale, isMobile: true, hasTouch: true });
  page.setDefaultTimeout(5000);
  const errors = [];
  page.on("pageerror", e => errors.push(e.message));
  t.after(() => assert.deepEqual(errors, []));
  return page;
}

async function packagedPhone(t, locale) {
  const page = await phone(t, locale);
  await page.route("**/*", route => {
    const { pathname, host } = new URL(route.request().url());
    if (host !== "localhost") return route.abort();
    if (pathname === "/api/catalog") return route.fulfill({ json: { cards, formats: {}, mechanisms: {} } });
    if (pathname.startsWith("/api/")) return route.fulfill({ json: { studyLanguages: ["en", "de"], user: null, phrases: [] } });
    const path = www + (pathname.includes(".") ? pathname.slice(1) : "index.html");
    if (!existsSync(path)) return route.fulfill({ status: 404 });
    return route.fulfill({ path });
  });
  return page;
}

testMedia(packagedPhone);

test("tapping Google sign-in in the packaged app opens native login and preserves a pending save", async t => {
  const page = await packagedPhone(t);
  // Run the real mobile runtime. Only the native end of the Capacitor bridge is simulated.
  await page.addInitScript(() => {
    if (location.pathname === "/") sessionStorage.setItem("unmumble.study", "de");
    window.androidBridge = {};
    window.loginCalls = [];
    window.Capacitor = {
      PluginHeaders: [
        { name: "App", methods: [{ name: "addListener", rtype: "callback" }, { name: "getLaunchUrl", rtype: "promise" }] },
        { name: "Unmumble", methods: ["request", "openLogin", "exchange"].map(name => ({ name, rtype: "promise" })) },
      ],
      nativeCallback: (plugin, method, args, callback) => {
        if (args.eventName === "appUrlOpen") window.loginCallback = callback;
        return "1";
      },
      nativePromise: async (plugin, method, args) => {
        if (method === "request") return { status: 200, body: JSON.stringify({ studyLanguages: ["en", "de"], user: null }) };
        if (plugin === "Unmumble" && method === "openLogin") window.loginCalls.push(args);
      },
    };
  });
  await page.goto("https://localhost/");
  const link = page.getByRole("link", { name: "Sign in with Google" }).first();
  const draft = "/practice?save=12345678-1234-1234-1234-123456789abc";
  assert.equal(new URL(await link.getAttribute("href"), page.url()).pathname, "/sign-in");
  for (const [index, savePath] of [null, draft, draft].entries()) {
    if (savePath) await link.evaluate((a, { path, base }) => { a.href = base + "?returnTo=" + encodeURIComponent(path); },
      { path: savePath, base: index === 1 ? "/sign-in" : "/login" });
    await link.tap();
    await page.waitForFunction(count => window.loginCalls.length === count, index + 1);
    const pending = await page.evaluate(() => JSON.parse(localStorage.getItem("unmumble.pendingLogin")));
    const call = await page.evaluate(() => window.loginCalls.at(-1));
    assert.match(call.challenge, /^[a-zA-Z0-9_-]{43}$/);
    assert.equal(call.study, "de");
    assert.equal(call.state, pending.state);
    assert.equal(pending.savePath, savePath);
    assert.equal(page.url(), "https://localhost/");
  }
  // An English link opened in the same WebView while the browser handled Google login.
  await page.evaluate(scheme => {
    sessionStorage.setItem("unmumble.study", "en");
    const { state } = window.loginCalls.at(-1);
    window.loginCallback({ url: scheme + "://login?code=" + "a".repeat(43) + "&state=" + state });
  }, scheme);
  await page.waitForURL("https://localhost" + draft);
  assert.equal(await page.evaluate(() => sessionStorage.getItem("unmumble.study")), "de");
  assert.equal(await page.evaluate(() => localStorage.getItem("unmumble.study")), null);
});

async function reminderPhone(t, { supported = true, blocked = false } = {}) {
  const page = await packagedPhone(t);
  await page.addInitScript(({ supported, blocked }) => {
    window.androidBridge = {};
    window.studyChanges = [];
    window.saves = [];
    window.reminders = { enabled: false, minute: 1140, signedIn: true, blocked, generation: 1 };
    window.account = { id: "learner" };
    const plugin = (name, methods) => ({ name, methods: methods.map(name => ({ name, rtype: "promise" })) });
    window.Capacitor = {
      PluginHeaders: [
        { name: "App", methods: [{ name: "addListener", rtype: "callback" }, { name: "getLaunchUrl", rtype: "promise" }] },
        plugin("Unmumble", supported ? ["request", "setStudy"] : ["request"]),
        ...(supported ? [plugin("ReviewReminders", ["read", "save", "openSettings", "setLanguage"])] : []),
      ],
      nativeCallback: () => "1",
      nativePromise: async (name, method, args) => {
        if (method === "request") return { status: 200, body: JSON.stringify({ studyLanguages: ["en", "de"], user: window.account }) };
        if (method === "setStudy") {
          window.studyChanges.push(args.code);
          if (window.failStudy) throw new Error("Cannot save study language");
          return;
        }
        if (name !== "ReviewReminders") return;
        if (method === "read" && window.failRead) throw new Error("Settings unavailable");
        if (method === "openSettings") window.reminders.blocked = false;
        if (method === "save") {
          window.saves.push(args);
          if (window.failSave) throw new Error("Schedule unavailable");
          Object.assign(window.reminders, args);
        }
        return { ...window.reminders };
      },
    };
  }, { supported, blocked });
  return page;
}

test("German guest examples wait for media consent and use German YouGlish", async t => {
  const page = await packagedPhone(t);
  const external = await monitor(page);
  await page.goto("https://localhost/trainer.html?phrase=Hallo&study=de&play=1");
  await page.locator("#allowMedia").waitFor();
  assert.deepEqual(external, []);
  assert.equal(await page.locator("#trainerSignIn").isVisible(), false);
  await page.locator("#allowMedia").click();
  await page.locator("mark").waitFor();
  const frame = page.frameLocator("#youglishWidgetHost iframe").locator("body");
  assert.equal(await frame.getAttribute("data-query"), JSON.stringify(['"Hallo"', "german"]));
});

test("the native study preference follows explicit switches and rolls back on a failed write", async t => {
  const page = await reminderPhone(t);
  await page.addInitScript(() => localStorage.setItem("unmumble.study", "de"));
  await page.goto("https://localhost/settings");
  const field = page.getByRole("combobox", { name: "Learning language" }).last();
  await field.waitFor();
  assert.equal(await field.getAttribute("value"), "de");
  assert.deepEqual(await page.evaluate(() => window.studyChanges), ["de"]);
  await page.evaluate(() => { window.failStudy = true; });
  await field.tap();
  await page.getByRole("option", { name: "English EN", exact: true }).tap();
  await page.waitForFunction(() => window.studyChanges.length === 2 && localStorage.getItem("unmumble.study") === "de");
  assert.deepEqual(await page.evaluate(() => window.studyChanges), ["de", "en"]);
  assert.equal(await field.getAttribute("value"), "de");
  await page.evaluate(async () => {
    window.failStudy = false;
    await window.unmumbleStudy.select("de");
  });
  assert.deepEqual(await page.evaluate(() => window.studyChanges), ["de", "en", "de"]);
});

test("switching courses in Android notification settings keeps the current section", async t => {
  const page = await reminderPhone(t);
  const url = "https://localhost/settings?section=notifications";
  await page.goto(url);
  const field = page.getByRole("combobox", { name: "Learning language" });
  await field.tap();
  await page.getByRole("option", { name: "Deutsch DE" }).tap();
  await page.locator('.course-switch [value="de"][role=combobox]').waitFor();
  await page.getByRole("switch", { name: "Word review reminder" }).waitFor();
  assert.equal(page.url(), url);
  assert.deepEqual(await page.evaluate(() => window.saves), []);
});

test("Android notification settings save a local time without opting in and disable in one tap", async t => {
  const page = await reminderPhone(t);
  await page.goto("https://localhost/settings");
  await page.getByRole("link", { name: "Notifications" }).tap();
  await page.getByRole("heading", { name: "Notifications" }).waitFor();
  const toggle = page.getByRole("switch", { name: "Word review reminder" });
  const time = page.getByLabel("Local time");
  assert.equal(await toggle.isChecked(), false);
  assert.equal(await time.inputValue(), "19:00");
  assert.deepEqual(await page.evaluate(() => window.saves), []);
  await time.fill("08:07");
  await toggle.tap();
  await page.locator('[role="switch"][aria-checked="true"]').waitFor();
  await time.fill("20:15");
  await toggle.tap();
  assert.equal(await toggle.isChecked(), false);
  assert.deepEqual(await page.evaluate(() => window.saves), [
    { enabled: false, minute: 487, language: "en", generation: 1 },
    { enabled: true, minute: 487, language: "en", generation: 1 },
    { enabled: true, minute: 1215, language: "en", generation: 1 },
    { enabled: false, minute: 1215, language: "en", generation: 1 },
  ]);
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
  await page.evaluate(() => { window.failSave = true; });
  await toggle.tap();
  await page.getByRole("alert").waitFor();
  assert.equal(await toggle.isChecked(), false);
});

test("Android permission recovery refreshes the switch without opting in", async t => {
  const page = await reminderPhone(t, { blocked: true });
  await page.goto("https://localhost/settings?section=notifications");
  const toggle = page.getByRole("switch");
  assert.equal(await toggle.isDisabled(), true);
  await page.getByRole("button", { name: "Android settings" }).tap();
  await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
  await page.locator('[role="switch"]:enabled').waitFor();
  assert.equal(await toggle.isChecked(), false);
  assert.deepEqual(await page.evaluate(() => window.saves), []);
});

test("direct links cannot opt in an expired session or shared demo account", async t => {
  const page = await reminderPhone(t);
  for (const account of [null, { id: "demo:play-1" }]) {
    await page.goto("https://localhost/settings?section=notifications");
    const toggle = page.getByRole("switch");
    await toggle.waitFor();
    await page.evaluate(user => { window.account = user; }, account);
    await toggle.tap();
    await page.locator('[role="switch"]:disabled').waitFor();
    assert.deepEqual(await page.evaluate(() => window.saves), []);
  }
});

test("blocked reminders can still be disabled offline and a read error can be retried", async t => {
  const page = await reminderPhone(t);
  await page.goto("https://localhost/settings?section=notifications");
  const toggle = page.getByRole("switch");
  await toggle.waitFor();
  await page.evaluate(() => {
    window.failRead = true;
    document.dispatchEvent(new Event("visibilitychange"));
  });
  await page.getByRole("alert").waitFor();
  await page.evaluate(() => {
    window.failRead = false;
    window.reminders.enabled = true;
    window.reminders.blocked = true;
    window.fetch = () => Promise.reject(new Error("offline"));
  });
  await page.getByRole("button", { name: "Try again" }).tap();
  await page.getByRole("alert").waitFor({ state: "hidden" });
  assert.equal(await toggle.isChecked(), true);
  assert.equal(await page.getByLabel("Local time").isDisabled(), true);
  await toggle.tap();
  assert.equal(await toggle.isChecked(), false);
});

test("a reminder opens the actual review queue even with a pending tour", async t => {
  const page = await packagedPhone(t);
  const accountId = "reviewer";
  await page.route("**/api/session", route => route.fulfill({ json: { user: { id: accountId } } }));
  await page.route("**/api/phrases", route => route.fulfill({ json: {
    user: { id: accountId }, phrases: [{ id: "p-due", text: "run into", status: "learning_now" }],
  } }));
  await page.route("**/api/settings/practice-tour", route => route.fulfill({ json: { accountId, status: "pending" } }));
  await page.route("**/api/practice-memory**", route => route.fulfill({ json: makeReviewBoard() }));
  await page.goto("https://localhost/practice?tab=review&from=reminder");
  await page.locator('.repeat-due [data-phrase-id="p-due"]').waitFor();
  assert.equal(await page.getByRole("tab", { name: /Review/ }).getAttribute("aria-selected"), "true");
});

test("an older Android shell falls back to normal settings", async t => {
  const page = await reminderPhone(t, { supported: false });
  await page.goto("https://localhost/settings?section=notifications");
  await page.getByRole("heading", { name: "Languages" }).waitFor();
  assert.equal(await page.getByRole("link", { name: "Notifications" }).count(), 0);
  await page.evaluate(() => window.unmumbleStudy.select("de"));
  assert.deepEqual(await page.evaluate(() => window.studyChanges), []);
});

async function touchGesture(page) {
  const session = await page.context().newCDPSession(page);
  return (type, x, y) => session.send("Input.dispatchTouchEvent", {
    type, touchPoints: x == null ? [] : [{ x, y }],
  });
}

test("pulling down refreshes server changes on release and keeps the selected Practice tab", async t => {
  const page = await packagedPhone(t);
  const user = { id: "learner" };
  let word = "before";
  await page.route("**/api/session", route => route.fulfill({ json: { user } }));
  await page.route("**/api/phrases", route => route.fulfill({ json: {
    user, phrases: [{ id: "term", text: word, status: "to_learn", translation: "", context: "", sourceType: "custom" }],
  } }));
  const url = "https://localhost/practice?from=link#top";
  await page.goto(url);
  await page.getByRole("tab", { name: /To Learn/ }).tap();
  const term = page.locator(".phrase-row__text").first();
  await term.filter({ hasText: "before" }).waitFor();
  word = "after";
  const touch = await touchGesture(page);
  const { x, y } = await term.boundingBox();
  await touch("touchStart", x + 5, y + 5);
  await page.locator(".practice-drag-preview").waitFor();
  await touch("touchMove", x + 5, y + 137);
  assert.equal(await page.locator("#pull-refresh").count(), 0);
  await touch("touchCancel");
  await page.locator(".practice-drag-preview").waitFor({ state: "hidden" });
  await touch("touchStart", x + 5, y + 5);
  await touch("touchMove", x + 5, y + 137);
  await page.locator("#pull-refresh").waitFor();
  assert.equal(await term.innerText(), "before");
  await Promise.all([page.waitForEvent("domcontentloaded"), touch("touchEnd")]);
  await term.filter({ hasText: "after" }).waitFor();
  assert.equal(page.url(), url);
});

test("pull to refresh cannot reload a live chat and returns after the reply", async t => {
  const page = await packagedPhone(t);
  const detail = chatDetail([]);
  await mockAuthenticatedChat(page, () => detail);
  const release = Promise.withResolvers();
  await page.route("**/api/ai/chats/chat-1/messages", async route => {
    const { clientMessageId } = route.request().postDataJSON();
    await release.promise;
    detail.messages.push(
      chatMessage({ id: "question", clientMessageId, role: "user", sequence: 1, status: "complete", content: "Hi" }),
      chatMessage({ id: "reply", clientMessageId, role: "assistant", sequence: 2, status: "complete", content: "Hello" }),
    );
    const parts = [{ type: "start", messageId: "reply" }, { type: "text-start", id: "t" },
      { type: "text-delta", id: "t", delta: "Hello" }, { type: "text-end", id: "t" },
      { type: "finish", finishReason: "stop" }];
    await route.fulfill({ contentType: "text/event-stream",
      body: parts.map(part => "data: " + JSON.stringify(part) + "\n\n").join("") });
  });
  await page.goto("https://localhost/chat?chat=chat-1");
  await page.locator(".ai-chat-composer textarea").fill("Hi");
  await page.locator(".ai-chat-send").tap();
  const touch = await touchGesture(page);
  const pull = async () => {
    await touch("touchStart", 170, 260);
    await touch("touchMove", 170, 390);
  };
  try {
    await page.locator(".chat-activity").waitFor();
    await pull();
    assert.equal(await page.locator("#pull-refresh").count(), 0);
    await touch("touchEnd");
  } finally { release.resolve(); }
  await page.locator('[data-chat-message-id="reply"]').waitFor();
  await page.locator("[data-turn-busy]").waitFor({ state: "detached" });
  await pull();
  await page.locator("#pull-refresh").waitFor();
  await touch("touchCancel");
});

test("pull to refresh respects scrolling, short or sideways gestures, cancellation and open dialogs", async t => {
  const page = await packagedPhone(t);
  const touch = await touchGesture(page);
  let loads = 0;
  page.on("domcontentloaded", () => loads++);
  await page.goto("https://localhost/");
  await page.evaluate(() => window.scrollTo(0, 500));
  assert.ok(await page.evaluate(() => window.scrollY > 0));
  await touch("touchStart", 180, 200);
  await touch("touchMove", 180, 340);
  await touch("touchEnd");
  await page.evaluate(() => window.scrollTo(0, 0));
  for (const [x, y, end] of [[180, 225, "touchEnd"], [350, 310, "touchEnd"], [180, 340, "touchCancel"]]) {
    await touch("touchStart", 180, 200);
    await touch("touchMove", x, y);
    await touch(end);
  }
  await page.evaluate(() => document.body.appendChild(document.createElement("dialog")).showModal());
  await touch("touchStart", 180, 200);
  await touch("touchMove", 180, 340);
  await touch("touchEnd");
  assert.equal(await page.locator("#pull-refresh").count(), 0);
  assert.equal(await page.locator("dialog[open]").count(), 1);
  assert.equal(loads, 1);
});

async function androidSpeech(page) {
  // Capacitor injects the APK's script before the packaged or OTA page runs.
  await page.addInitScript({ content: `
    if (window === top) {
      delete window.SpeechSynthesisUtterance;
      delete window.speechSynthesis;
      window.calls = [];
      window.pending = [];
      window.Capacitor = { Plugins: { Pronunciation: {
        speak: ({ text }) => new Promise((resolve, reject) => {
          window.calls.push(text);
          window.pending.push({ resolve, reject });
        }),
        stop: async () => { window.calls.push("stop"); },
      } } };
    }
    ${readFileSync(new URL("../native/android/pronunciation.js", import.meta.url), "utf8")}
  ` });
  return () => page.evaluate(() => window.calls);
}

test("Android pronunciation switches phrases, stops on navigation and recovers after a voice error", async t => {
  const page = await packagedPhone(t);
  const calls = await androidSpeech(page);
  const button = name => page.getByRole("button", { name, exact: true });
  await page.goto("https://localhost/practice");
  await button("Listen to “figure out”").tap();
  await page.getByRole("tab", { name: "Review" }).tap();
  await button("Listen to “put off”").tap();
  await page.evaluate(() => window.pending[0].reject());
  await button("Stop reading “put off”").tap();
  assert.deepEqual(await calls(), ["figure out", "stop", "put off", "stop"]);
  assert.equal(await page.locator(".phrase-speech-error").count(), 0);

  await page.goto("https://localhost/library");
  await button("Listen to “tell him”").tap();
  await page.evaluate(() => window.pending[0].reject());
  await page.locator(".phrase-speech-error").waitFor();
  await button("Listen to “tell him”").tap();
  await page.evaluate(() => window.pending[1].resolve());
  await button("Listen to “tell him”").waitFor();
  assert.deepEqual(await calls(), ["tell him", "tell him"]);
  assert.equal(await page.locator(".phrase-speech-error").count(), 0);
});

test("Android pronunciation reads the selected caption word and stops on a new selection", async t => {
  const page = await packagedPhone(t);
  const calls = await androidSpeech(page);
  await monitor(page);
  await page.route("**/api/translate", route => route.fulfill({ json: { translation: "Пожалуйста" } }));
  await page.goto("https://localhost/trainer.html?phrase=tell+me");
  await page.locator("#allowMedia").click();
  const words = page.locator("#captionText .caption-word");
  await words.first().tap();
  const speak = page.locator("#speakTranslationBtn");
  await speak.tap();
  assert.equal(await speak.getAttribute("aria-pressed"), "true");
  await words.nth(1).tap();
  assert.deepEqual(await calls(), ["Please", "stop"]);
  assert.equal(await speak.getAttribute("aria-pressed"), "false");
});

test("the packaged app renders its routes without a remote website", async t => {
  const page = await packagedPhone(t);
  for (const path of ["/", "/practice", "/library", "/chat", "/videos", "/settings", "/ai", "/extension", "/privacy"]) {
    await page.goto("https://localhost" + path);
    await page.locator("#root").getByRole("main").first().waitFor({ state: "attached" });
    assert.ok((await page.locator("#root").innerText()).trim().length > 20, path);
  }
  await page.goto("https://localhost/trainer?phrase=hold%20off");
  // The trainer may normalize %20 to + when it resolves a saved card.
  await page.waitForURL(url => url.pathname === "/trainer.html" && url.searchParams.get("phrase") === "hold off");
  await page.locator("#loginLink").waitFor({ state: "attached" });
});

test("the packaged app signs out from Account and restores the guest header", async t => {
  const page = await packagedPhone(t, "ru-RU");
  await page.setViewportSize({ width: 320, height: 640 });
  const calls = [];
  await page.route("**/api/session", route => route.fulfill({
    json: { user: calls.length ? null : { id: "reader", email: "reader@example.com" } },
  }));
  await page.route("**/api/logout", route => {
    calls.push(route.request().method());
    return route.fulfill({ json: {} });
  });
  await page.goto("https://localhost/settings");
  const account = page.getByRole("region", { name: "Аккаунт", exact: true });
  const exit = account.getByRole("link", { name: "Выйти" });
  await exit.waitFor();
  assert.equal(await page.locator(".site-account a[href='/logout']").count(), 0);
  assert.deepEqual(calls, []);
  await exit.tap();
  await page.waitForURL("https://localhost/");
  await page.locator(".site-account a[href^='/sign-in']").waitFor();
  assert.deepEqual(calls, ["POST"]);
});

test("the packaged collection celebrates a repeat and shows one badge with two dates", async t => {
  const page = await packagedPhone(t, "ru-RU");
  await page.setViewportSize({ width: 320, height: 740 });
  const user = { id: "reader" };
  const first = { badgeId: "bugHunter", source: "owner", grantId: "a", awardedAt: "2026-10-10T12:00:00Z" };
  const repeat = { ...first, grantId: "b", awardedAt: "2026-12-10T12:00:00Z" };
  await page.route("**/api/session", route => route.fulfill({ json: { user } }));
  await page.route(/\/api\/progress\?/, route => route.fulfill({
    json: { personal: buildProgress([], new Date(), "UTC", DEFAULT_GOAL), league: null },
  }));
  await page.route("**/api/progress/badges", route => route.fulfill({ json:
    route.request().postDataJSON().action === "ack" ? { ok: true } :
      { grants: [repeat, first], pending: [{ ...repeat, count: 2 }], leaseId: "lease" },
  }));
  const shown = page.waitForRequest(request => request.url().endsWith("/progress/badges")
    && request.postDataJSON().action === "ack");
  await page.goto("https://localhost/progress");
  assert.deepEqual((await shown).postDataJSON(), { action: "ack", grantId: "b", accountId: user.id, leaseId: "lease" });
  await page.getByRole("button", { name: "Показать значок" }).tap();
  const sheet = page.getByRole("dialog");
  assert.equal(await sheet.locator("time").count(), 2);
  await sheet.getByRole("button", { name: "К коллекции" }).tap();
  const tile = sheet.getByRole("button", { name: /Охотник за багами/ });
  assert.equal(await tile.count(), 1);
  assert.equal(await tile.locator("b").textContent(), "×2");
  assert.ok(await sheet.evaluate(el => el.scrollWidth <= el.clientWidth));
});

test("the packaged trainer and library link to Progress on a narrow phone", async t => {
  const page = await packagedPhone(t, "ru-RU");
  await page.setViewportSize({ width: 320, height: 740 });
  const now = new Date("2026-12-29T12:00:00Z");
  await page.clock.setFixedTime(now);
  const user = { id: "reader" };
  await page.route("**/api/session", route => route.fulfill({ json: { user } }));
  await page.route("**/api/phrases", route => route.fulfill({ json: { user, phrases: [] } }));
  await page.route(/\/api\/progress(?:\?.*)?$/, route => route.fulfill({
    json: { personal: buildProgress([], now, "UTC", DEFAULT_GOAL), league: null },
  }));
  await page.goto("https://localhost/trainer.html?phrase=tell+me");
  await page.locator("#declineMedia").tap();
  await page.locator("#practiceSettingsButton").tap();
  const trainerLink = page.locator("#trainerProgress");
  await trainerLink.waitFor();
  assert.equal(await trainerLink.getAttribute("href"), "/progress");
  assert.ok(await page.locator("#loginLink").isHidden());
  assert.equal(await page.locator("a[href='/logout']").count(), 0);
  await page.goto("https://localhost/library");
  await page.getByRole("link", { name: "Прогресс" }).tap();
  await page.getByRole("progressbar").waitFor();
  assert.equal(page.url(), "https://localhost/progress");
  assert.equal(await page.locator(".site-progress").getAttribute("aria-current"), "page");
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
});

test("the packaged home continues past Try a phrase to the final action and footer", async t => {
  const page = await packagedPhone(t);
  for (const width of [320, 412]) {
    await page.setViewportSize({ width, height: 740 });
    await page.goto("https://localhost/");
    await page.locator("#home-try").waitFor();
    const story = page.locator(".home-phrases + .home-story");
    assert.ok(await story.isVisible(), "home ends after Try a phrase");
    const browse = story.locator(".landing-final a");
    assert.equal(await browse.getAttribute("href"), "/library");
    await page.evaluate(() => window.scrollTo({ top: document.documentElement.scrollHeight, behavior: "instant" }));
    const privacy = page.locator('footer a[href="/privacy"]');
    assert.ok(await privacy.evaluate(link => {
      const { x, y, width, height } = link.getBoundingClientRect();
      return link.contains(document.elementFromPoint(x + width / 2, y + height / 2));
    }), "footer must be reachable above the bottom navigation");
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    await browse.click();
    await page.waitForURL("https://localhost/library");
  }
});

test("Library and Practice keep text between the play and action buttons on phones", async t => {
  const page = await packagedPhone(t, "ru-RU");
  const user = { id: "learner" };
  await page.route("**/api/session", route => route.fulfill({ json: { user } }));
  await page.route("**/api/phrases", route => route.fulfill({
    json: { user, phrases: cards.map(card => ({
      ...card, status: "learning_now", pattern: card.analysis.pattern, ipa: card.analysis.ipa,
      context: "", translation: "", updated_at: new Date().toISOString(),
    })) },
  }));
  for (const width of [320, 412]) {
    await page.setViewportSize({ width, height: 740 });
    for (const path of ["/library", "/practice"]) {
      await page.goto("https://localhost" + path);
      const tabs = page.locator('html[lang="ru"] .library-formats');
      await tabs.waitFor();
      assert.ok(await tabs.evaluate(el => el.scrollWidth <= el.clientWidth), path + " clips translated tabs");
      const first = page.locator(".phrase-row").first();
      await first.locator(".phrase-row__term").waitFor();
      const bounds = selector => first.locator(selector).first().boundingBox();
      const label = await bounds(".sr-only");
      assert.ok(label.width <= 1 && label.height <= 1, path + " exposes screen reader text");
      const term = await bounds(".phrase-row__term");
      const play = await bounds(".phrase-row__play");
      const action = await bounds(".phrase-row__actions");
      assert.ok(term.x >= play.x + play.width && term.x + term.width <= action.x + 1, path);
      assert.ok(term.width > width * 0.4, path + " squeezes the term into a button column");
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    }
  }
});

for (const platform of ["android", "ios"]) {
  test(platform + " popup sends just the selection, rechecks edits, saves and guards Undo", async t => {
    const page = await phone(t);
    const system = platform === "ios" ? "dark" : "light";
    const other = system === "dark" ? "light" : "dark";
    await page.emulateMedia({ colorScheme: system });
    await page.setViewportSize({ width: 320, height: 360 });
    let preference = "";
    let approved = false;
    let closed = false;
    const calls = [];
    const selected = '  Hold   off <b> ';
    let study; // Older shells omit the fourth argument.
    let guest = false;
    let sameLanguage = false;
    let studyLanguages = ["en", "de"];
    await page.exposeFunction("nativeMessage", async message => {
      const { operation, id, data } = message;
      if (operation === "ready") return page.evaluate(args => window.showSelection(...args), [selected, preference, approved, study]);
      if (operation === "consent") { approved = true; return; }
      if (operation === "close") { closed = true; return; }
      if (operation === "theme") {
        preference = message.theme;
        return;
      }
      calls.push({ operation, data });
      if (operation === "translate" && sameLanguage) {
        return page.evaluate(response => window.receiveSelectionResponse(response), {
          id, status: 422, body: JSON.stringify({ code: "unsupported_language" }),
        });
      }
      const result = {
        session: { studyLanguages, user: guest ? null : { id: "owner" } },
        translate: { translation: "подожди" },
        lookup: { match: data.translation === "подожди" ? "saved" : "none" },
        save: { id: "card", created: true, updated_at: "revision", translation: data.translation },
        read: { user: { id: "changed" }, phrases: [] },
      }[operation];
      await page.evaluate(response => window.receiveSelectionResponse(response), {
        id, status: operation === "save" ? 201 : 200, body: JSON.stringify(result),
      });
    });
    await page.evaluate(platform => {
      if (platform === "android") window.UnmumbleSelection = { postMessage: value => window.nativeMessage(JSON.parse(value)) };
      else window.webkit = { messageHandlers: { selection: { postMessage: window.nativeMessage } } };
    }, platform);
    const html = readFileSync(www + "selection.html", "utf8");
    const checkBrand = async theme => {
      const logo = page.getByRole("img", { name: "Unmumble" });
      await logo.waitFor();
      const svg = readFileSync(new URL("../../public/brand/unmumble-logo-" + theme + ".svg", import.meta.url));
      assert.ok(await logo.evaluate((img, expected) => img.complete && img.naturalWidth > 0 && img.currentSrc === expected,
        "data:image/svg+xml;base64," + svg.toString("base64")));
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    };
    await page.setContent(html);
    await page.getByText(/sends the selected text to DeepL/).waitFor();
    assert.deepEqual(calls, []);
    assert.equal(await page.locator("#study").textContent(), "EN");
    await page.getByRole("button", { name: "Cancel" }).click();
    assert.equal(closed, true);
    assert.equal(approved, false);
    assert.deepEqual(calls, []);
    study = "de";
    await page.setContent(html);
    await page.getByRole("button", { name: "Allow and translate" }).click();
    assert.equal(await page.locator("#study").textContent(), "DE");
    assert.equal(await page.locator("#term").getAttribute("lang"), "de");
    await page.getByText("Already in your vocabulary", { exact: false }).waitFor();
    assert.equal(approved, true);
    await checkBrand(system);
    assert.equal(await page.locator("#term").textContent(), "Hold off <b>");
    assert.equal(await page.locator("#term b").count(), 0);
    assert.deepEqual(calls[1], { operation: "translate", data: { text: "Hold off <b>" } });
    await page.locator("#meaning").fill("отложить");
    await page.getByRole("button", { name: "Switch to " + other + " theme" }).click();
    await checkBrand(other);
    assert.equal(preference, other);
    assert.equal(await page.locator("#meaning").inputValue(), "отложить");
    assert.equal(calls.filter(c => c.operation === "translate").length, 1);
    await page.getByRole("button", { name: "Save to Unmumble" }).click();
    await page.getByRole("button", { name: "Undo" }).click();
    await page.getByText(/Could not confirm removal/).waitFor();
    assert.deepEqual(calls.find(c => c.operation === "save").data, { text: "Hold off <b>", translation: "отложить" });
    assert.ok(!calls.some(c => c.operation === "undo"));
    await page.setContent(html);
    await page.getByText("Already in your vocabulary", { exact: false }).waitFor();
    await checkBrand(other);
    await page.getByRole("button", { name: "Switch to " + system + " theme" }).click();
    await checkBrand(system);
    assert.equal(preference, system);
    sameLanguage = true;
    await page.setContent(html);
    await page.getByText(/Choose a different native language/).waitFor();
    assert.equal(await page.getByRole("button", { name: "Try again" }).count(), 0);
    sameLanguage = false;
    guest = true;
    await page.setContent(html);
    await page.getByText(/Sign in from the Unmumble app to save/).waitFor();
    assert.equal(await page.locator("#study").textContent(), "DE");
    assert.equal(await page.locator("#meaning").inputValue(), "подожди");
    studyLanguages = undefined;
    calls.length = 0;
    await page.setContent(html);
    await page.getByText(/learning language is temporarily unavailable/).waitFor();
    assert.deepEqual(calls.map(c => c.operation), ["session"]);
  });
}

test("chat follows native selection handles after touch cancellation and keeps the selected phrase for Translate", async t => {
  const page = await packagedPhone(t);
  const detail = chatDetail([chatMessage({
    id: "m1", role: "assistant", sequence: 1, clientMessageId: "t1",
    status: "complete", content: "Try to **keep moving** forward.",
  })]);
  await mockAuthenticatedChat(page, () => detail);
  let request;
  await page.route("**/api/translate", route => {
    request = route.request().postDataJSON();
    return route.fulfill({ json: { translation: "продолжать двигаться" } });
  });
  await page.goto("https://localhost/chat?chat=chat-1");
  const word = page.getByRole("button", { name: "Actions for word keep" });
  const toolbar = page.getByRole("toolbar");
  // The WebView can take over a long press before touchend. Subsequent handle
  // movements change the document range without sending another touch event.
  await word.evaluate(element => {
    element.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, pointerType: "touch" }));
    element.dispatchEvent(new TouchEvent("touchstart", { bubbles: true }));
    element.dispatchEvent(new TouchEvent("touchcancel", { bubbles: true }));
    getSelection().selectAllChildren(element);
  });
  await toolbar.waitFor();
  assert.equal(await toolbar.locator("blockquote").textContent(), "keep");
  await page.getByRole("button", { name: "Actions for word moving" }).evaluate(element => {
    getSelection().extend(element.firstChild, element.textContent.length);
  });
  await toolbar.locator("blockquote").filter({ hasText: "keep moving" }).waitFor({ state: "attached" });
  assert.equal(await page.evaluate(() => getSelection().toString()), "keep moving");
  await toolbar.getByRole("button", { name: "Translate" }).tap();
  await toolbar.getByText("продолжать двигаться").waitFor();
  assert.deepEqual(request, { text: "keep moving", context: "Try to keep moving forward." });
});

test("native AI waits for permission, remembers it only for the current account and supports declining", async t => {
  const page = await packagedPhone(t, "en-US");
  // The runtime has already selected web transport. Only the native UI flag is needed here.
  await page.route("**/mobile-runtime.js", route => route.fulfill({
    contentType: "text/javascript", body: "window.Capacitor = {isNativePlatform: () => true};",
  }));
  let id = "demo-one";
  let loads = 0;
  await page.route("**/api/session", route => route.fulfill({ json: { user: { id, name: "Demo", email: "demo@example.org" } } }));
  await page.route("**/api/ai/chats", route => {
    loads++;
    return route.fulfill({ json: { generationConfigured: true, chats: [] } });
  });
  const open = () => page.goto("https://localhost/chat");
  await page.addInitScript(() => localStorage.setItem("unmumble.chatConsent.v1:demo-one", "yes"));
  await open();
  await page.getByText(/preferred name.*OpenRouter/).waitFor();
  await page.getByRole("link", { name: "Cancel" }).click();
  await page.waitForURL("https://localhost/");
  assert.equal(loads, 0);
  await open();
  await page.getByRole("button", { name: /Allow and open chat/ }).click();
  await page.locator(".ai-chat-workspace").waitFor();
  await page.reload();
  await page.locator(".ai-chat-workspace").waitFor();
  id = "demo-two";
  await page.reload();
  await page.getByText(/OpenRouter/).waitFor();
  assert.ok(loads >= 1);
});

test("saved-video thumbnails respect media consent for the active account", async t => {
  const page = await packagedPhone(t, "en-US");
  await page.route("**/mobile-runtime.js", route => route.fulfill({
    contentType: "text/javascript", body: "window.Capacitor = {isNativePlatform: () => true};",
  }));
  await page.addInitScript(() => {
    localStorage.setItem("unmumble.mediaConsent.v1:another-user", "allow");
  });
  const user = { id: "learner" };
  await page.route("**/api/session", route => route.fulfill({ json: { user } }));
  await page.route("**/api/videos", route => route.fulfill({
    json: { videos: [{
      id: "v1", videoId: "abcdefghijk", originQuery: "tell him", restoreQuery: "tell him",
      restoreAnchorTime: 4, language: "english", accent: "us",
      updatedAt: new Date().toISOString(), createdAt: new Date().toISOString(),
    }] },
  }));
  const images = [];
  page.on("request", req => { if (new URL(req.url()).host === "i.ytimg.com") images.push(req.url()); });
  await page.goto("https://localhost/videos");
  const frame = page.locator(".watch-frame").first();
  await frame.waitFor();
  assert.equal(await frame.evaluate(el => getComputedStyle(el).backgroundImage), "none");
  assert.deepEqual(images, []);
  await page.evaluate(() => localStorage.setItem("unmumble.mediaConsent.v1:learner", "allow"));
  await Promise.all([page.waitForRequest("https://i.ytimg.com/**"), page.reload()]);
  assert.deepEqual(images, ["https://i.ytimg.com/vi/abcdefghijk/hqdefault.jpg"]);
});

test("the packaged chat reads native chunks while the POST is open and keeps the first line visible", async t => {
  const page = await packagedPhone(t, "en-US");
  await page.addInitScript(detail => {
    window.androidBridge = {};
    let notify;
    const json = data => ({ status: 200, body: JSON.stringify(data) });
    window.Capacitor = {
      PluginHeaders: [
        { name: "App", methods: [{ name: "addListener", rtype: "callback" }, { name: "getLaunchUrl", rtype: "promise" }] },
        { name: "Unmumble", methods: [
          { name: "addListener", rtype: "callback" }, { name: "removeListener", rtype: "promise" },
          { name: "request", rtype: "promise" },
        ] },
      ],
      nativeCallback(plugin, method, args, callback) {
        if (plugin === "Unmumble" && args.eventName === "chatChunk") notify = callback;
        return "123";
      },
      async nativePromise(plugin, method, args) {
        if (method !== "request") return;
        if (args.path === "/api/session") return json({ user: { id: "reader", name: "Reader", email: "r@example.org" } });
        if (args.path === "/api/ai/chats") return json({ generationConfigured: true, chats: [detail] });
        if (args.path === "/api/ai/chats/chat-1") return json({ chat: detail });
        if (args.path !== "/api/ai/chats/chat-1/messages") return json({});
        if (!args.streamId) throw new Error("Missing stream ID");
        const emit = part => notify({ streamId: args.streamId, line: "data: " + JSON.stringify(part) });
        emit({ type: "start", messageId: "reply" });
        emit({ type: "text-start", id: "t" });
        emit({ type: "text-delta", id: "t", delta: "Read this first." });
        await new Promise(resolve => { window.finishChat = resolve; });
        const more = "\n\nAnother example.".repeat(35);
        emit({ type: "text-delta", id: "t", delta: more });
        emit({ type: "text-end", id: "t" });
        emit({ type: "finish", finishReason: "stop" });
        const { clientMessageId, content } = JSON.parse(args.body);
        detail.messages = [
          { id: "user", role: "user", sequence: 1, content, status: "complete", clientMessageId },
          { id: "reply", role: "assistant", sequence: 2, content: "Read this first." + more, status: "complete", clientMessageId },
        ];
        return { status: 200, contentType: "text/event-stream" };
      },
    };
  }, chatDetail([]));
  await page.goto("https://localhost/chat?chat=chat-1");
  await page.getByRole("button", { name: /Allow and open chat/ }).click();
  await page.locator(".ai-chat-composer textarea").fill("Examples, please.");
  await page.locator(".ai-chat-send").tap();
  const first = page.locator(".ai-chat-message.assistant p").first();
  await first.waitFor();
  assert.equal(await first.innerText(), "Read this first.");
  await page.evaluate(() => window.finishChat());
  await page.locator(".ai-chat-jump-latest").waitFor();
  assert.ok(await first.evaluate(el => el.getBoundingClientRect().top >= el.closest('[role="log"]').getBoundingClientRect().top));
});
