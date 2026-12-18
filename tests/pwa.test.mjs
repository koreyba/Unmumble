import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { runInNewContext } from "node:vm";
import { JSDOM } from "jsdom";
import { GET } from "../app/manifest.webmanifest/route.ts";

const asset = path => readFileSync(new URL("../public/" + path, import.meta.url));

test("web app launches on the current stage origin and includes install icons", async () => {
  const response = GET(new Request("https://preview.example.org/manifest.webmanifest"));
  assert.equal(response.headers.get("content-type"), "application/manifest+json");
  const manifest = await response.json();
  assert.deepEqual(manifest.related_applications, [
    { platform: "webapp", url: "/manifest.webmanifest", id: "https://preview.example.org/" },
  ]);
  assert.equal(manifest.display, "standalone");
  assert.equal(manifest.launch_handler.client_mode, "navigate-existing");
  assert.equal(manifest.start_url, "/");
  assert.equal(manifest.scope, "/");
  for (const [size, purpose] of [[192, "any"], [512, "any"], [512, "maskable"]]) {
    const icon = manifest.icons.find(i => i.sizes === size + "x" + size && i.purpose === purpose);
    const url = new URL(icon.src, "https://preview.example.org");
    assert.equal(url.searchParams.get("v"), "2");
    const png = asset(url.pathname.slice(1));
    assert.equal(png.readUInt32BE(16), size);
    assert.equal(png.readUInt32BE(20), size);
  }
  const mono = manifest.icons.find(i => i.purpose === "monochrome");
  assert.equal(mono.type, "image/svg+xml");
  assert.match(asset(mono.src.slice(1)).toString(), /<svg /);
});

function setup(userAgent = "Android Mobile", standalone = false, dismissed = false, lookup) {
  const { window } = new JSDOM('<button data-install>Install</button>',
    { runScripts: "outside-only", url: "https://preview.example.org/" });
  Object.defineProperties(window.navigator, {
    userAgent: { value: userAgent },
    standalone: { value: standalone },
  });
  const button = window.document.querySelector("button");
  window.HTMLDialogElement.prototype.showModal = function () { this.open = true; };
  window.HTMLDialogElement.prototype.close = function () {
    this.open = false;
    this.dispatchEvent(new window.Event("close"));
  };
  if (dismissed) window.localStorage.setItem("unmumble:install-dismissed", "1");
  if (lookup) window.navigator.getInstalledRelatedApps = lookup;
  window.eval(asset("install.js").toString());
  return { window, button };
}

test("installation needs a click, consumes each prompt once and keeps the app action after installation", async () => {
  const { window, button } = setup();
  const event = new window.Event("beforeinstallprompt", { cancelable: true });
  let calls = 0;
  event.prompt = async () => { calls++; return { outcome: "dismissed" }; };
  window.dispatchEvent(event);
  assert.equal(event.defaultPrevented, true);
  assert.equal(calls, 0);
  button.click();
  await Promise.resolve();
  assert.equal(calls, 1);
  assert.equal(window.document.querySelector("dialog"), null);
  button.click();
  assert.equal(calls, 1);
  const dialog = window.document.querySelector("dialog");
  assert.equal(dialog.open, true);
  window.dispatchEvent(new window.Event("appinstalled"));
  assert.equal(dialog.open, false);
  assert.equal(window.document.documentElement.hasAttribute("data-installed"), true);
  button.click();
  assert.match(window.document.querySelector("dialog h2").textContent, /installed/i);
  window.close();
});

test("manual help offers the prompt if Chrome becomes ready while it is open", () => {
  const { window, button } = setup();
  button.click();
  const dialog = window.document.querySelector("dialog");
  assert.equal(dialog.open, true);
  assert.match(dialog.querySelector("p").textContent, /install/i);
  window.dispatchEvent(new window.Event("beforeinstallprompt"));
  assert.equal(dialog.querySelector("[data-install]").hidden, false);
});

test("desktop keeps native browser behavior without an install bar", () => {
  const { window } = setup("Mozilla/5.0 (Macintosh; Intel Mac OS X)");
  assert.equal(window.document.documentElement.dataset.installPlatform, undefined);
  const event = new window.Event("beforeinstallprompt", { cancelable: true });
  window.dispatchEvent(event);
  assert.equal(event.defaultPrevented, false);
});

test("mobile install instructions match the device even if the old suggestion was dismissed", () => {
  for (const [agent, platform, text] of [
    ["Android Mobile", "android", /Chrome/],
    ["iPhone", "ios", /Safari/],
    ["iPad", "ios", /Safari/],
  ]) {
    const { window, button } = setup(agent, false, true);
    assert.equal(window.document.documentElement.dataset.installPlatform, platform);
    assert.equal(window.document.documentElement.hasAttribute("data-install-dismissed"), false);
    button.click();
    assert.match(window.document.querySelector("dialog p").textContent, text);
  }
});

test("mobile standalone windows show installation status instead of repeating installation", () => {
  const { window, button } = setup("iPhone", true);
  assert.equal(window.document.documentElement.dataset.installPlatform, "ios");
  assert.ok(window.document.documentElement.hasAttribute("data-installed"));
  button.click();
  assert.match(window.document.querySelector("dialog h2").textContent, /installed/i);
  assert.equal(window.document.querySelector("dialog button[data-install]"), null);
});

test("declining the system prompt leaves the app action ready for a later attempt", async () => {
  const { window, button } = setup();
  const event = new window.Event("beforeinstallprompt");
  let calls = 0;
  event.prompt = () => { calls++; return { outcome: "dismissed" }; };
  window.dispatchEvent(event);
  button.click();
  await Promise.resolve();
  assert.equal(window.localStorage.getItem("unmumble:install-dismissed"), null);
  assert.equal(window.document.documentElement.hasAttribute("data-installed"), false);
  window.dispatchEvent(event);
  button.click();
  assert.equal(calls, 2);
});

const installedApp = { platform: "webapp", url: "https://preview.example.org/manifest.webmanifest" };

test("installed app is recognized on a fresh page without a prior appinstalled event", async () => {
  const { window, button } = setup("Android", false, false, async () => [installedApp]);
  await new Promise(resolve => setImmediate(resolve));
  assert.ok(window.document.documentElement.hasAttribute("data-installed"));
  button.click();
  assert.equal(window.document.querySelector("dialog h2").textContent, "Unmumble is installed");
  window.close();
});

test("detection failure leaves manual installation available and does not invent an installed state", async () => {
  const { window, button } = setup("Android", false, false, async () => { throw Error("not available"); });
  button.click();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(window.document.documentElement.hasAttribute("data-installed"), false);
  assert.match(window.document.querySelector("dialog p").textContent, /Chrome/);
  window.close();
});

test("a stale query cannot undo installation and a later check detects removal", async () => {
  let finish;
  const first = new Promise(resolve => { finish = resolve; });
  let calls = 0;
  const { window } = setup("Android", false, false, () => ++calls === 1 ? first : Promise.resolve([]));
  window.dispatchEvent(new window.Event("appinstalled"));
  finish([]);
  await new Promise(resolve => setImmediate(resolve));
  assert.ok(window.document.documentElement.hasAttribute("data-installed"));
  window.dispatchEvent(new window.PageTransitionEvent("pageshow", { persisted: true }));
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(window.document.documentElement.hasAttribute("data-installed"), false);
  window.close();
});

test("returning from a browser install replaces even a previously captured prompt", async () => {
  let apps = [];
  const { window, button } = setup("Android", false, false, async () => apps);
  const event = new window.Event("beforeinstallprompt");
  let calls = 0;
  event.prompt = () => { calls++; };
  window.dispatchEvent(event);
  apps = [installedApp];
  window.dispatchEvent(new window.Event("focus"));
  await new Promise(resolve => setImmediate(resolve));
  assert.ok(window.document.documentElement.hasAttribute("data-installed"));
  button.click();
  assert.equal(calls, 0);
  window.close();
});

test("accepting a prompt only shows Installed when the browser confirms this PWA", async () => {
  for (const installed of [true, false]) {
    let apps = [];
    const { window, button } = setup("Android", false, false, async () => apps);
    const event = new window.Event("beforeinstallprompt");
    event.prompt = async () => {
      apps = installed ? [installedApp] : [{ ...installedApp, url: "https://other.example/manifest.webmanifest" }];
      return { outcome: "accepted" };
    };
    window.dispatchEvent(event);
    button.click();
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(window.document.documentElement.hasAttribute("data-installed"), installed);
    assert.equal(window.localStorage.length, 0);
    window.close();
  }
});

test("the service worker revalidates page loads and preserves the offline fallback", async () => {
  const origin = "https://preview.example.org";
  const listeners = {};
  const self = {
    location: { origin },
    addEventListener(name, callback) { listeners[name] = callback; },
    skipWaiting: async () => "activated",
  };
  const attempts = [];
  const fetch = async (request, options) => {
    if (request.destination === "script") {
      attempts.push(options?.cache);
      return new Response(null, { status: 404 });
    }
    if (request.url.endsWith("/chat")) throw new Error("offline");
    return new Response(options.cache);
  };
  runInNewContext(asset("sw.js").toString(), { self, URL, fetch, Response, setTimeout: resolve => resolve() });
  function dispatch(type, request) {
    let result;
    const capture = promise => { result = promise; };
    listeners[type]({ request, respondWith: capture, waitUntil: capture });
    return result;
  }

  assert.equal(await dispatch("install"), "activated");
  const navigation = { url: origin + "/settings?tab=language", method: "GET", mode: "navigate" };
  const page = await dispatch("fetch", navigation);
  assert.equal(await page.text(), "no-cache");
  for (const change of [{ method: "POST" }, { mode: "cors" }, { url: origin + "/api/session" }, { url: "https://other.example/" }]) {
    assert.equal(dispatch("fetch", { ...navigation, ...change }), undefined);
  }
  const script = { ...navigation, url: origin + "/assets/page-ab123456.js", mode: "cors", destination: "script" };
  assert.equal(dispatch("fetch", { ...script, url: "https://other.example/assets/page-ab123456.js" }), undefined);
  assert.equal(dispatch("fetch", { ...script, url: origin + "/api/data.js" }), undefined);
  assert.equal((await dispatch("fetch", script)).status, 404);
  assert.deepEqual(attempts, [undefined, "reload"]);
  const offline = await dispatch("fetch", { ...navigation, url: origin + "/chat" });
  assert.equal(offline.headers.get("cache-control"), "no-store");
  assert.match(await offline.text(), /offline/);
});
