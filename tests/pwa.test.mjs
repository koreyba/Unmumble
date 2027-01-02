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

test("startup keeps the offline worker and suppresses install suggestions without prompting", () => {
  for (const userAgent of ["Android Mobile", "iPhone", "iPad", "Desktop"]) {
    const { window } = new JSDOM("", { runScripts: "outside-only", url: "https://preview.example.org/" });
    Object.defineProperty(window.navigator, "userAgent", { value: userAgent });
    const registered = [];
    window.navigator.serviceWorker = { register: async path => registered.push(path) };
    window.eval(asset("install.js").toString());
    assert.deepEqual(registered, ["/sw.js"]);
    const event = new window.Event("beforeinstallprompt", { cancelable: true });
    let calls = 0;
    event.prompt = () => { calls++; };
    window.dispatchEvent(event);
    assert.equal(event.defaultPrevented, true, userAgent);
    assert.equal(calls, 0);
    assert.equal(window.document.querySelector("dialog, [data-install]"), null);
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
