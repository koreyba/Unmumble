import { expect, test } from "@playwright/test";
import { chatDetail, mockAuthenticatedChat } from "../e2e/helpers/chat";

test.use({ serviceWorkers: "block" });

test("built chat starts the on-device model on demand and discards silence without uploading", async ({ page }) => {
  test.setTimeout(120_000);
  const requests: string[] = [];
  const posts: string[] = [];
  page.context().on("request", req => {
    if (req.url().includes("/tinyasr/")) requests.push(new URL(req.url()).pathname);
    if (req.method() === "POST") posts.push(req.url());
  });
  // Only stub the account and microphone. Use the actual deployed worklet,
  // worker, compressed weights, language detector and WebAssembly runtime.
  await mockAuthenticatedChat(page, () => chatDetail([]));
  let native = "uk";
  await page.route("**/api/ai/chats", route => route.fulfill({ json: {
    generationConfigured: true, dictationProvider: null, localDictation: { model: "tinyasr-v10", native },
    chats: [chatDetail([])],
  } }));
  await page.addInitScript(() => {
    navigator.mediaDevices.getUserMedia = async () => {
      document.documentElement.dataset.mic = "requested";
      const ctx = new AudioContext();
      const silence = ctx.createConstantSource();
      silence.offset.value = 0;
      const output = ctx.createMediaStreamDestination();
      silence.connect(output);
      silence.start();
      await ctx.resume();
      return output.stream;
    };
  });
  await page.goto("/chat?view=focus&chat=chat-1");
  const field = page.locator(".ai-chat-composer textarea");
  const mic = page.getByRole("button", { name: "Dictate (up to 3 min)", exact: true });
  await field.fill("Keep me");
  await expect(mic).toBeVisible();
  expect(requests).toEqual([]);
  await mic.click();
  const stop = page.getByRole("button", { name: "Finish dictation" });
  const ready = page.getByText("Ready to dictate. Tap the microphone.");
  await expect(ready).toBeVisible({ timeout: 85_000 });
  await expect(mic).toBeVisible();
  await expect(page.getByRole("button", { name: "Speak", exact: true })).toHaveCount(0);
  await expect(page.locator("html")).not.toHaveAttribute("data-mic", "requested");
  await expect(field).toBeEditable();
  expect(requests.map(path => path.split("/").pop())).toEqual(["tinyasr.wasm", "vad.bin", "lid.bin", "en-ru-uk"]);
  await mic.click();
  await expect(stop).toBeVisible();
  await expect(ready).toBeHidden();
  await expect(page.locator(".ai-chat-dictation time")).toContainText(/0:0[1-9]/);
  await expect(page.locator(".ai-chat-dictation small")).toHaveText("Auto · UK + EN");
  await stop.click();
  await expect(page.getByText(/Could not transcribe/)).toBeVisible();
  await expect(field).toBeEditable();
  await expect(field).toHaveValue("Keep me");
  expect(posts.filter(url => url.includes("/api/ai/"))).toEqual([]);
  // German needs a second model, but reuses the already cached English pack.
  native = "de";
  await page.reload();
  requests.length = 0;
  await mic.click();
  await expect(ready).toBeVisible({ timeout: 55_000 });
  expect(requests).toEqual(["/tinyasr/v10/assets/fr-de"]);
  await page.keyboard.press("Escape");
  await expect(ready).toBeHidden();
  await page.reload();
  await expect(mic).toBeVisible();
  requests.length = 0;
  await page.context().setOffline(true);
  await mic.click();
  await expect(stop).toBeVisible({ timeout: 12_000 });
  await expect(ready).toBeHidden();
  expect(requests).toEqual([]);
  await page.getByRole("button", { name: "Cancel dictation" }).click();
  expect(posts.filter(url => url.includes("/api/ai/"))).toEqual([]);
});
