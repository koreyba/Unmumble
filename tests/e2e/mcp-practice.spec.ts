import { expect, test } from "@playwright/test";
import { practiceHtml } from "../../lib/mcp/practice-html";

test("the chat widget starts the requested trainer and opens its direct link", async ({ page, baseURL }) => {
  const url = baseURL + "/trainer?phrase=take+it+easy";
  await page.route("https://youglish.com/public/emb/widget.js", route => route.fulfill({
    contentType: "application/javascript",
    body: `window.YG = { Widget: class {
      fetch(query) { document.body.dataset.practiceQuery = query }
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
  await expect(trainer.locator("#viewerPhrase")).toHaveText("take it easy");
  await expect(trainer.locator("body")).toHaveAttribute("data-practice-query", /take it easy/);
  await app.getByRole("link").click();
  await expect(page.locator("body")).toHaveAttribute("data-open", url);
});
