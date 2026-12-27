import { expect, test } from "@playwright/test";
import { practiceHtml } from "../../lib/mcp/practice-html";

test("the chat widget autoplays unsaved text and opens its direct link", async ({ page, baseURL }) => {
  const url = baseURL + "/trainer?phrase=rock+%26+roll%3F&play=1";
  await page.route("**/api/session", route => route.fulfill({ json: { user: null } }));
  await page.route("https://youglish.com/public/emb/widget.js", route => route.fulfill({
    contentType: "application/javascript",
    body: `window.YG = { Widget: class {
      constructor(id, { events }) { this.events = events; }
      fetch(query) {
        this.query = query;
        queueMicrotask(() => {
          this.events.onVideoChange({ video: "example0001", trackNumber: 0 });
          this.events.onPlayerReady();
          this.events.onPlayerStateChange({ state: 2 });
        });
      }
      play() {
        document.body.dataset.playedQuery = this.query;
        this.events.onPlayerStateChange({ state: 1 });
      }
    } };
    window.onYouglishAPIReady();`,
  }));
  await page.setContent(`<script>
    window.addEventListener("message", ({ data, source }) => {
      const send = payload => source.postMessage({ jsonrpc:"2.0", ...payload }, "*");
      if (data.method === "ui/initialize") send({id:data.id, result:{protocolVersion:"2026-01-26"}});
      if (data.method === "ui/notifications/initialized") {
        send({method:"ui/notifications/tool-result", params:{structuredContent:{url:"${url}"}}});
      }
      if (data.method === "ui/open-link") document.body.dataset.open = data.params.url;
    });
  </script><iframe id="app" sandbox="allow-scripts allow-same-origin"></iframe>`);
  await page.locator("#app").evaluate((el, html) => { (el as HTMLIFrameElement).srcdoc = html; }, practiceHtml(baseURL!));
  const app = page.frameLocator("#app");
  const trainer = app.frameLocator("iframe");
  await expect(trainer.locator("#viewerPhrase")).toHaveText("rock & roll?");
  await expect(trainer.frameLocator("#youglishWidgetHost iframe").locator("body")).toHaveAttribute("data-played-query", '"rock & roll?"');
  expect(await trainer.locator("body").evaluate(() => localStorage.getItem("unmumble-guest-library-v1"))).toBeNull();
  await app.getByRole("link").click();
  await expect(page.locator("body")).toHaveAttribute("data-open", url);
});

const sessionKey = "unmumble-trainer-v1:learner";
const savedUrl = "/trainer?phrase=example&phraseId=p1&play=1&saved=1";
async function savedSession(page: import("@playwright/test").Page, guest = false) {
  await page.addInitScript(key => {
    if (location.origin === "null") return;
    localStorage.setItem(key, JSON.stringify({ source: "youglish", accent: "uk", exampleMode: "all" }));
    HTMLMediaElement.prototype.play = async function() { document.body.dataset.audio = this.src; };
  }, sessionKey);
  await page.route("**/api/session", route => route.fulfill({ json: { user: guest ? null : { id: "learner" } } }));
  await page.route("**/api/phrases?id=p1", route => route.fulfill({ json: {
    phrases: [{ id: "p1", text: "example", status: "learning_now" }],
    examples: [
      { id: "other", provider: "tatoeba", external_id: "101", caption: "Other", phrase_id: "p1", query: "example" },
      { id: "target", provider: "tatoeba", external_id: "202", caption: "Right audio", phrase_id: "p1", query: "example" },
      { id: "video", provider: "youglish", external_id: "example0001", phrase_id: "p1", query: "stored query", accent: "aus" },
    ],
  } }));
  await page.route("https://api.tatoeba.org/**", route => route.fulfill({ status: 204 }));
  await page.route("https://youglish.com/public/emb/widget.js", route => route.fulfill({
    contentType: "application/javascript",
    body: `window.YG = { Widget: class {
      constructor(id, { events }) { this.events = events; }
      fetch(query, lang, accent) {
        document.body.dataset.fetchCount = String(Number(document.body.dataset.fetchCount || 0) + 1);
        document.body.dataset.request = JSON.stringify([query, lang, accent]);
        this.events.onVideoChange({ video: "example0001", trackNumber: 0 });
        this.events.onPlayerReady();
        this.events.onSpeedChange({ speed: 0.75 });
      }
      play() { document.body.dataset.played = "yes"; this.events.onPlayerStateChange({ state: 1 }); }
    } }; window.onYouglishAPIReady();`,
  }));
}

test("a link selects an exact saved audio in the widget without starting YouGlish", async ({ page, baseURL }) => {
  await savedSession(page);
  const url = baseURL + savedUrl + "&provider=tatoeba&exampleId=target";
  await page.setContent('<iframe id="app"></iframe>');
  await page.locator("#app").evaluate((el, html) => { (el as HTMLIFrameElement).srcdoc = html; }, practiceHtml(baseURL!));
  const app = page.frameLocator("#app");
  await expect(app.locator("a")).toBeAttached();
  await page.locator("#app").evaluate((el, href) => (el as HTMLIFrameElement).contentWindow!.postMessage({
    jsonrpc: "2.0", method: "ui/notifications/tool-result", params: { structuredContent: { url: href } },
  }, "*"), url);
  await expect(app.locator("a")).toHaveAttribute("href", url);
  const trainer = app.frameLocator("iframe");
  await expect(trainer.locator("body")).toHaveAttribute("data-audio", /\/202\/file$/);
  await expect(trainer.locator("script[src*='youglish.com'], #youglishWidgetHost iframe")).toHaveCount(0);
});

test("saved YouGlish links target the clip and keep the learner's settings", async ({ page }) => {
  await savedSession(page);
  await page.goto(savedUrl + "&provider=youglish&exampleId=video&accent=aus");
  const player = page.frameLocator("#youglishWidgetHost iframe").locator("body");
  await expect(player).toHaveAttribute("data-request", JSON.stringify(["stored query #example0001", "english", "aus"]));
  await expect(player).toHaveAttribute("data-played", "yes");
  await expect(player).toHaveAttribute("data-fetch-count", "1");
  expect(await page.evaluate(key => JSON.parse(localStorage.getItem(key)!), sessionKey))
    .toMatchObject({ source: "youglish", accent: "uk", exampleMode: "all", speed: 0.75 });
});

for (const guest of [true, false]) {
  test("a missing or private example does not start a different clip, guest=" + guest, async ({ page }) => {
    await savedSession(page, guest);
    await page.goto(savedUrl + "&exampleId=missing");
    await expect(page.locator("#status")).toHaveClass(/error/);
    await expect(page.locator("script[src*='youglish.com'], #youglishWidgetHost iframe")).toHaveCount(0);
    await expect(page.locator("body")).not.toHaveAttribute("data-audio", /.+/);
  });
}
