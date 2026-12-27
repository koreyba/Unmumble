import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync, existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { chromium } from "@playwright/test";

const www = fileURLToPath(new URL("../www/", import.meta.url));
async function phone(t) {
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 375, height: 740 }, isMobile: true });
  page.setDefaultTimeout(5000);
  const errors = [];
  page.on("pageerror", e => errors.push(e.message));
  t.after(() => assert.deepEqual(errors, []));
  return page;
}

test("the packaged app renders its routes without a remote website", async t => {
  const page = await phone(t);
  await page.route("**/*", route => {
    const { pathname, host } = new URL(route.request().url());
    if (host !== "localhost") return route.abort();
    if (pathname.startsWith("/api/")) return route.fulfill({ json: { user: null, phrases: [] } });
    const path = www + (pathname.includes(".") ? pathname.slice(1) : "index.html");
    if (!existsSync(path)) return route.fulfill({ status: 404 });
    return route.fulfill({ path });
  });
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

for (const platform of ["android", "ios"]) {
  test(platform + " popup sends just the selection, rechecks edits, saves and guards Undo", async t => {
    const page = await phone(t);
    const calls = [];
    const selected = '  Hold   off <b> ';
    await page.exposeFunction("nativeMessage", async message => {
      const { operation, id, data } = message;
      if (operation === "ready") return page.evaluate(text => window.showSelection(text), selected);
      calls.push({ operation, data });
      const result = {
        session: { user: { id: "owner" } },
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
    await page.setContent(readFileSync(www + "selection.html", "utf8"));
    await page.getByText("Already in your vocabulary", { exact: false }).waitFor();
    assert.equal(await page.locator("#term").textContent(), "Hold off <b>");
    assert.equal(await page.locator("#term b").count(), 0);
    assert.deepEqual(calls[1], { operation: "translate", data: { text: "Hold off <b>" } });
    await page.locator("#meaning").fill("отложить");
    await page.getByRole("button", { name: "Save to Unmumble" }).click();
    await page.getByRole("button", { name: "Undo" }).click();
    await page.getByText(/Could not confirm removal/).waitFor();
    assert.deepEqual(calls.find(c => c.operation === "save").data, { text: "Hold off <b>", translation: "отложить" });
    assert.ok(!calls.some(c => c.operation === "undo"));
  });
}
