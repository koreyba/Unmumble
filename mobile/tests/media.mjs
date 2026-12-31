import assert from "node:assert/strict";
import test from "node:test";

const trainer = "https://localhost/trainer.html?phrase=tell+me";
const provider = "https://youglish.com/public/emb/widget.js";
const player = "#youglishWidgetHost iframe";
const widget = `
  window.YG = { Widget: class {
    constructor(id, { events }) { this.events = events; }
    fetch(query, language) {
      document.body.dataset.query = JSON.stringify([query, language]);
      this.events.onFetchDone({ totalResult: 1 });
      this.events.onVideoChange({ video: "example0001", trackNumber: 0 });
      this.events.onPlayerReady();
      this.events.onCaptionChange({ video: "example0001", id: 1, caption: "Please [[[tell me]]] more." });
      this.events.onPlayerStateChange({ state: 2 });
    }
    play() { this.events.onPlayerStateChange({ state: 1 }); }
    pause() { this.events.onPlayerStateChange({ state: 2 }); }
  } };
  window.onYouglishAPIReady();
`;

export async function monitor(page) {
  const requests = [];
  page.on("request", request => {
    if (new URL(request.url()).hostname !== "localhost") requests.push(request.url());
  });
  await page.route(provider, route => route.fulfill({ contentType: "application/javascript", body: widget }));
  return requests;
}

export function testMedia(packagedPhone) {
  test("an old Android bridge boots the offline Trainer without media or update plugins", async t => {
    const page = await packagedPhone(t);
    const external = await monitor(page);
    const failures = [];
    page.on("response", response => { if (!response.ok()) failures.push(response.url()); });
    await page.addInitScript(() => {
      window.androidBridge = {};
      window.attempts = [];
      window.Capacitor = {
        PluginHeaders: [
          { name: "App", methods: [{ name: "addListener", rtype: "callback" }, { name: "getLaunchUrl", rtype: "promise" }] },
          { name: "Unmumble", methods: [{ name: "request", rtype: "promise" }] },
        ],
        nativeCallback: () => "1",
        nativePromise: async (plugin, method, args) => {
          if (method === "request") {
            window.attempts.push([args.method, args.path]);
            throw new Error("offline");
          }
        },
      };
    });
    await page.goto(trainer);
    await page.locator("#declineMedia").click();
    await page.locator("#reviewMedia").waitFor();
    assert.deepEqual(await page.evaluate(() => window.attempts), [["GET", "/api/session"]]);
    assert.equal(await page.evaluate(() => window.unmumbleSupportsDictation()), false);
    assert.equal(await page.evaluate(() => typeof window.UnmumbleTrainer.createRepeat), "function");
    assert.equal(await page.locator(player).count(), 0);
    assert.deepEqual(failures, []);
    assert.deepEqual(external, []);
  });

  test("online examples stay off after declining, including source changes and later launches", async t => {
    const page = await packagedPhone(t, "ru-RU");
    const requests = await monitor(page);
    await page.setViewportSize({ width: 320, height: 640 });
    await page.goto(trainer + "&play=1");
    const dialog = page.locator("#mediaConsent");
    await page.getByRole("heading", { name: "Разрешить примеры из сети?" }).waitFor();
    for (const word of ["YouGlish", "Tatoeba", "YouTube", "IP-адрес", "аналитики", "рекламы"]) {
      assert.ok((await dialog.innerText()).includes(word));
    }
    assert.ok(await dialog.evaluate(el => el.scrollWidth <= el.clientWidth));
    await page.locator("#declineMedia").click();
    await page.locator("#practiceSettingsButton").click();
    await page.locator('[data-source="tatoeba"]').click();
    await page.locator('[data-source="youglish"]').click();
    await page.reload();
    await page.locator("#reviewMedia").waitFor();
    assert.equal(await dialog.isVisible(), false);
    assert.deepEqual(requests, []);
    assert.equal(await page.locator(player).count(), 0);
    await page.locator("#reviewMedia").click();
    await page.keyboard.press("Escape");
    assert.deepEqual(requests, []);
  });

  test("only the isolated player loads provider code, with captions, playback and revocation", async t => {
    const page = await packagedPhone(t);
    const requests = await monitor(page);
    await page.goto(trainer);
    await page.locator("#allowMedia").waitFor();
    assert.deepEqual(requests, []);
    await page.locator("#allowMedia").click();
    await page.locator("mark").waitFor();
    assert.deepEqual(requests, [provider]);
    assert.equal(await page.locator('script[src*="youglish.com"]').count(), 0);
    const frame = page.frameLocator(player).locator("body");
    assert.equal(await frame.getAttribute("data-query"), JSON.stringify(['"tell me"', "english"]));
    assert.deepEqual(await frame.evaluate(() => {
      const blocked = read => { try { read(); return false; } catch { return true; } };
      return [window.origin, blocked(() => parent.document), blocked(() => parent.Capacitor), blocked(() => localStorage)];
    }), ["null", true, true, true]);
    await page.getByRole("button", { name: "Play playback" }).click();
    await page.getByRole("button", { name: "Pause playback" }).click();
    await page.reload();
    await page.locator("mark").waitFor();
    assert.deepEqual(requests, [provider, provider]);
    await page.locator("#practiceSettingsButton").click();
    await page.locator("#mediaSettings").click();
    await Promise.all([page.waitForEvent("domcontentloaded"), page.locator("#declineMedia").click()]);
    await page.locator("#reviewMedia").waitFor();
    assert.equal(await page.locator(player).count(), 0);
    assert.deepEqual(requests, [provider, provider]);
  });

  test("a slow widget gets one manual retry 15 seconds after consent, including script load time", async t => {
    const page = await packagedPhone(t, "ru-RU");
    await page.clock.install({ time: new Date("2026-01-01T12:00:00Z") });
    let requests = 0;
    await page.route(provider, route => route.fulfill({
      contentType: "application/javascript",
      body: ++requests === 1 ? `
        window.YG = { Widget: class {
          constructor(id, { events }) { this.events = events; }
          fetch() {
            document.body.dataset.requested = "yes";
            setTimeout(() => this.events.onError({ code: 3 }), 5000);
          }
        } };
        setTimeout(() => window.onYouglishAPIReady(), 2000);
        document.body.dataset.waiting = "yes";
      ` : widget,
    }));
    await page.goto(trainer);
    await page.locator("#allowMedia").waitFor();
    await page.clock.pauseAt(new Date("2026-01-01T12:00:10Z"));
    await page.locator("#allowMedia").evaluate(button => button.click());
    await page.frameLocator(player).locator("body[data-waiting]").waitFor({ state: "attached" });
    await page.clock.runFor(2000);
    await page.frameLocator(player).locator("body[data-requested]").waitFor({ state: "attached" });
    await page.clock.runFor(5000);
    const retry = page.getByRole("button", { name: "Повторить", exact: true });
    assert.equal(await page.locator("#status.error").count(), 0);
    assert.ok(await page.getByText("Видео ещё загружается…").isVisible());
    await page.clock.runFor(7999);
    assert.equal(await retry.isVisible(), false);
    await page.clock.runFor(1);
    assert.ok(await retry.isVisible());
    assert.equal(requests, 1);
    await retry.click();
    await page.locator("mark").waitFor();
    assert.equal(requests, 2);
    assert.equal(await page.locator(player).count(), 1);
    assert.equal(await page.frameLocator(player).locator("body").getAttribute("data-query"), JSON.stringify(['"tell me"', "english"]));
    await page.clock.runFor(16000);
    assert.equal(await retry.isVisible(), false);
    assert.equal(await page.getByText("Видео ещё загружается…").isVisible(), false);
  });

  test("the first-use tour permits retry when the provider script has not responded", async t => {
    const page = await packagedPhone(t);
    await page.clock.install();
    await page.route("**/api/session", route => route.fulfill({ json: { user: { id: "learner" } } }));
    let requests = 0;
    await page.route(provider, route => route.fulfill({
      contentType: "application/javascript",
      body: ++requests === 1 ? "document.body.dataset.stalled = 'yes';" : widget,
    }));
    await page.goto(trainer + "&tour=1");
    await page.locator("#allowMedia").click();
    await page.frameLocator(player).locator("body[data-stalled]").waitFor({ state: "attached" });
    await page.clock.fastForward(15_000);
    await page.getByRole("button", { name: "Retry", exact: true }).click();
    await page.locator("mark").waitFor();
    assert.equal(requests, 2);
    assert.equal(await page.locator(".trainer-tour").isVisible(), true);
  });

  test("the player rejects unrelated frames, spoofed origins and malformed ports before its one handshake", async t => {
    const page = await packagedPhone(t);
    await monitor(page);
    await page.goto(trainer);
    await page.locator("#allowMedia").waitFor();
    const accepted = await page.evaluate(() => {
      // Exercise each check independently, including a trusted browser event
      // from another opaque frame, before the real frame can answer.
      const add = window.addEventListener;
      const remove = window.removeEventListener;
      let connect;
      window.addEventListener = function(type, callback, options) {
        if (type === "message") connect = callback;
        return add.call(this, type, callback, options);
      };
      document.getElementById("allowMedia").click();
      window.addEventListener = add;
      window.removeEventListener = function(type, callback, options) {
        if (type === "message" && callback === connect) {
          document.body.dataset.handshakeClosed = "yes";
          window.removeEventListener = remove;
        }
        return remove.call(this, type, callback, options);
      };
      const received = [];
      const port = { postMessage: value => received.push(value) };
      const source = document.querySelector("#youglishWidgetHost iframe").contentWindow;
      const event = { source, isTrusted: true, origin: "null", data: "unmumble:youglish:connect", ports: [port] };
      for (const invalid of [{ source: window }, { origin: location.origin }, { isTrusted: false },
        { data: "wrong" }, { ports: [] }, { ports: [port, port] }]) {
        connect({ ...event, ...invalid });
      }
      return received;
    });
    assert.deepEqual(accepted, []);
    await page.locator("mark").waitFor();
    assert.equal(await page.locator("body").getAttribute("data-handshake-closed"), "yes");
  });

  test("a shared phone asks the next account before loading any media", async t => {
    const page = await packagedPhone(t);
    const requests = await monitor(page);
    let id = "first";
    await page.route("**/api/session", route => route.fulfill({ json: { user: { id } } }));
    await page.goto(trainer);
    await page.locator("#allowMedia").click();
    await page.locator("mark").waitFor();
    id = "second";
    await page.reload();
    await page.locator("#declineMedia").click();
    assert.deepEqual(requests, [provider]);
  });

  test("an old WebView exposing androidBridge inside subframes cannot load third-party code", async t => {
    const page = await packagedPhone(t);
    const requests = await monitor(page);
    await page.addInitScript(() => { if (parent !== window) window.androidBridge = {}; });
    await page.goto(trainer);
    await page.locator("#allowMedia").click();
    await page.locator("#status.error").waitFor();
    assert.match(await page.locator("#status").innerText(), /Android System WebView.*Tatoeba/);
    assert.equal(await page.locator(player).count(), 0);
    assert.deepEqual(requests, []);
  });

  test("a failed provider shows a recovery message and never loads in the parent", async t => {
    const page = await packagedPhone(t, "ru-RU");
    await page.route(provider, route => route.abort());
    await page.goto(trainer);
    await page.locator("#allowMedia").click();
    await page.locator("#status.error").filter({ hasText: "Проверьте подключение" }).waitFor();
    assert.equal(await page.locator('script[src*="youglish.com"], #youglishWidgetHost iframe').count(), 0);
  });

  test("Tatoeba search and audio wait for permission and never start the video service", async t => {
    const page = await packagedPhone(t);
    const requests = await monitor(page);
    await page.addInitScript(() => {
      localStorage.setItem("unmumble-trainer-v1:anonymous", JSON.stringify({ source: "tatoeba" }));
      HTMLMediaElement.prototype.play = async function() {};
    });
    await page.route("https://api.tatoeba.org/v1/sentences?*", route => route.fulfill({
      headers: { "Access-Control-Allow-Origin": "*" },
      json: { data: [{ id: 1, text: "Please tell me.", audios: [{ id: 10, author: "Example", license: "CC BY" }] }] },
    }));
    await page.goto(trainer);
    await page.locator("#declineMedia").click();
    await page.locator("#reviewMedia").click();
    assert.deepEqual(requests, []);
    await page.locator("#allowMedia").click();
    await page.locator("#tatoebaAudio[src]").waitFor({ state: "attached" });
    assert.equal(new URL(requests[0]).searchParams.get("q"), "tell me");
    assert.equal(await page.locator("#tatoebaAudio").getAttribute("src"), "https://api.tatoeba.org/v1/audios/10/file");
    assert.ok(requests.every(url => url.startsWith("https://api.tatoeba.org/")));
  });
}
