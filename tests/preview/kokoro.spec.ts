import { expect, test, type Page } from "@playwright/test";
import { kokoroFiles, kokoroPath } from "../../lib/kokoro/assets";
import { chatDetail, chatMessage, mockAuthenticatedChat } from "../e2e/helpers/chat";

test.use({ serviceWorkers: "block" });

const localFiles = new Map(kokoroFiles.map(file => [
  kokoroPath + file.name, "outputs/kokoro/v1/assets/" + file.name,
]));

async function interruptedDownload(page: Page, baseURL: string | undefined, localWeights = false) {
  if (!baseURL) throw new Error("Missing local preview URL");
  const origin = new URL(baseURL).origin;
  const context = page.context();
  await context.route(url => url.origin !== origin, route => route.abort());
  await context.addCookies([{ url: origin, name: "test_access", value: "allowed", httpOnly: true, sameSite: "Lax" }]);
  const message = chatMessage({
    id: "m-1", role: "assistant", clientMessageId: "turn-1", sequence: 1, status: "complete",
    content: 'Listen.\n```unmumble-v1\n{"audio":{"text":"We had to figure out the answer.","words":["figure out"]}}\n```',
  });
  await mockAuthenticatedChat(page, () => chatDetail([message]));

  // The actual speech worker fetches and verifies the built WASM. CI stops
  // before the first weight. Local runs also commit two blocks before failure.
  const failAt = localWeights ? 2 : 0;
  const requests: string[] = [];
  await context.route(url => url.origin === origin && (url.pathname.endsWith(".wasm") || url.pathname.startsWith(kokoroPath)),
    async route => {
      const path = new URL(route.request().url()).pathname;
      const name = path.endsWith(".wasm") ? "WebAssembly" : path.slice(kokoroPath.length);
      const cookie = await route.request().headerValue("cookie");
      if (!cookie?.split("; ").includes("test_access=allowed")) {
        requests.push("unauthorized: " + name);
        return route.fulfill({ status: 401 });
      }
      requests.push(name);
      if (path.endsWith(".wasm")) return route.continue();
      if (!localWeights || requests.length === failAt + 2) return route.fulfill({ status: 502 });
      const file = localFiles.get(path);
      if (!file) return route.fulfill({ status: 404 });
      return route.fulfill({ path: file, contentType: "application/octet-stream" });
    });
  await page.goto("/chat?view=focus&chat=chat-1");
  const card = page.locator(".speech-card");
  await card.getByRole("button", { name: "Download voice model" }).click();
  await expect(card.getByRole("alert")).toContainText("Download failed", { timeout: 15_000 });
  expect(requests).toEqual(["WebAssembly", ...kokoroFiles.slice(0, failAt + 1).map(file => file.name)]);
  const resume = card.getByRole("button", { name: "Resume download" });
  await expect(resume).toBeVisible();
  return { card, resume, requests, failAt };
}

test("the built speech worker keeps first-party access for WebAssembly and model chunks", async ({ baseURL, page }) => {
  await interruptedDownload(page, baseURL);
});

test("local FP32 resumes across reload, generates the passage and replays offline", async ({ baseURL, page, context }) => {
  test.skip(process.env.KOKORO_LOCAL_FP32 !== "1", "Requires the local FP32 files in outputs/kokoro/v1/assets");
  test.setTimeout(180_000);
  const { card, resume, requests, failAt } = await interruptedDownload(page, baseURL, true);
  await page.reload();
  await resume.click();
  const audio = card.locator("audio[controls]");
  await expect(audio).toBeVisible({ timeout: 140_000 });
  await expect(audio).toHaveJSProperty("paused", true);
  await audio.press("Space");
  await expect.poll(() => audio.evaluate((el: HTMLAudioElement) => el.currentTime)).toBeGreaterThan(0.1);
  await expect(card.getByRole("button", { name: "Check comprehension" })).toBeVisible();

  await page.reload();
  const listen = card.getByRole("button", { name: "Listen", exact: true });
  await expect(listen).toBeVisible();
  await context.setOffline(true);
  await listen.click();
  await expect.poll(() => audio.evaluate((el: HTMLAudioElement) => el.currentTime)).toBeGreaterThan(0.1);
  // Only the interrupted block was requested twice.
  const expected = kokoroFiles.map(file => file.name);
  expected.splice(failAt, 0, expected[failAt]);
  expect(requests).toEqual(["WebAssembly", ...expected]);
});
