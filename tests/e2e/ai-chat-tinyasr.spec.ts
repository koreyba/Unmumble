import { expectReleased } from "./helpers/microphone";
import { expect, test, type Page } from "@playwright/test";
import { chatDetail, chatMessage, mockAuthenticatedChat } from "./helpers/chat";

test.use({ serviceWorkers: "block" });

async function openLocal(page: Page, native: string) {
  await mockAuthenticatedChat(page, () => chatDetail([]));
  await page.route("**/api/ai/chats", route => {
    return route.fulfill({ json: {
      generationConfigured: true, chats: [chatDetail([])],
      dictationProvider: null, localDictation: { model: "tinyasr-v10", native },
    } });
  });
  await page.goto("/chat?view=focus&chat=chat-1");
  return {
    field: page.locator(".ai-chat-composer textarea"),
    mic: page.getByRole("button", { name: "Dictate (up to 3 min)", exact: true }),
    stop: page.getByRole("button", { name: "Finish dictation" }),
    send: page.getByRole("button", { name: "Stop and send", exact: true }),
    cancel: page.getByRole("button", { name: "Cancel dictation" }),
  };
}

test("offers only Auto and the native language, remembers the mode and closes on Escape", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 640 });
  await openLocal(page, "uk");
  const button = page.getByRole("button", { name: /Dictation language/ });
  await expect(button).toHaveText("Auto");
  await button.click();
  const panel = page.getByRole("group", { name: "Dictation language" });
  await expect(panel.getByRole("button")).toHaveCount(2);
  await expect(panel).toBeInViewport({ ratio: 0.99 });
  await expect(panel.locator("p")).toHaveText("Speech is transcribed on this device. Your audio stays here.");
  await expect(panel.getByRole("button", { name: /^Auto/ })).toContainText("Українська + English");
  await panel.getByRole("button", { name: "Українська", exact: true }).click();
  await page.reload();
  await expect(button).toHaveText("UK");
  await button.click();
  await page.keyboard.press("Escape");
  await expect(panel).toBeHidden();
  await expect(button).toBeFocused();
});

test("a saved English-only choice now starts Auto dictation", async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("unmumble:dictation-mode:v1", "en"));
  await recognizer(page, "auto", "ru");
  await testMic(page);
  const { mic, field, cancel } = await openLocal(page, "ru");
  await expect(page.getByRole("button", { name: /Dictation language/ })).toHaveText("Auto");
  await mic.click();
  await expect(field).toHaveValue("what does");
  await cancel.click();
});

test("English profiles dictate without a language switcher", async ({ page }) => {
  await recognizer(page, "native", "en");
  await testMic(page);
  const { mic, field, stop } = await openLocal(page, "en-US");
  await expect(mic).toBeVisible();
  await expect(page.getByRole("button", { name: /Dictation language/ })).toHaveCount(0);
  await mic.click();
  await expect(field).toHaveValue("what does");
  await expect(page.locator(".ai-chat-dictation small")).toHaveText("EN");
  await stop.click();
  await expect(field).toHaveValue("what does it mean?");
});

async function testMic(page: Page, permission: "pending" | "denied" | "allowed" = "allowed") {
  await page.addInitScript(permission => {
    navigator.mediaDevices.getUserMedia = async () => {
      if (permission === "denied") throw new DOMException("Denied", "NotAllowedError");
      const ctx = new AudioContext();
      const tone = ctx.createOscillator();
      const output = ctx.createMediaStreamDestination();
      tone.connect(output);
      tone.start();
      await ctx.resume();
      Object.assign(window, { testStream: output.stream });
      if (permission === "pending") {
        await new Promise<void>(resolve => window.addEventListener("grant", () => resolve(), { once: true }));
      }
      return output.stream;
    };
  }, permission);
}

test("cold download waits for a tap, allows edits and recovers from cancellation and corrupt data", async ({ page }) => {
  const attempts: string[] = [];
  let release!: () => void;
  const paused = new Promise<void>(resolve => { release = resolve; });
  await page.context().route("**/tinyasr/v10/assets/*", async route => {
    attempts.push(new URL(route.request().url()).pathname);
    if (attempts.length === 1) {
      await paused;
      return route.abort().catch(() => {});
    }
    await route.fulfill({ contentType: "application/octet-stream", body: "incomplete" });
  });
  await testMic(page);
  const { field, mic } = await openLocal(page, "de");
  const cancel = page.getByRole("button", { name: "Cancel download" });
  await field.fill("First");
  const position = await mic.boundingBox();
  expect(attempts).toEqual([]);
  try {
    await mic.click();
    await expect(page.getByRole("progressbar", { name: "Preparing dictation…", exact: true })).toBeVisible();
    await expect(cancel).toBeVisible();
    // The shared desktop button style lifts hovered controls by one pixel.
    await page.mouse.move(0, 0);
    await expect.poll(() => cancel.boundingBox()).toEqual(position);
    await expect(mic).toBeHidden();
    await expect(page.locator(".dictation-download")).toContainText("Downloading language files · 0 of 72 MB");
    await expect.poll(() => attempts.length).toBe(1);
    await page.evaluate(() => {
      Object.defineProperty(document, "hidden", { configurable: true, value: true });
      document.dispatchEvent(new Event("visibilitychange"));
      Reflect.deleteProperty(document, "hidden");
      document.dispatchEvent(new Event("visibilitychange"));
    });
    await expect(page.getByRole("progressbar")).toBeVisible();
    await field.fill("Edited while downloading");
    await cancel.click();
    await expect(mic).toBeVisible();
    await expect(page.getByRole("progressbar")).toBeHidden();
  } finally {
    release();
  }
  await expect(field).toHaveValue("Edited while downloading");
  await mic.click();
  await expect(page.getByText(/Download failed/)).toBeVisible();
  expect(attempts).toEqual(Array(2).fill("/tinyasr/v10/assets/tinyasr.wasm"));
  expect(await page.evaluate(() => "testStream" in window)).toBe(false);
  await expect(field).toHaveValue("Edited while downloading");
  await expect(field).toBeEditable();
  await expect(mic).toBeVisible();
});

test("opening feedback during a cached model start cancels before microphone access", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await testMic(page);
  await page.addInitScript(() => {
    window.Worker = class extends Worker {
      constructor(url: string | URL, options?: WorkerOptions) {
        super(url, options);
        if (options?.name !== "tinyasr") return;
        // Hold the initial request until the feedback dialog has focus.
        this.postMessage = () => {
          document.documentElement.dataset.model = "loading";
          window.addEventListener("ready-model", () => {
            this.dispatchEvent(new MessageEvent("message", { data: { type: "cached" } }));
          }, { once: true });
        };
        this.terminate = () => {
          document.documentElement.dataset.model = "cancelled";
          super.terminate();
        };
      }
    };
  });
  const { field, mic } = await openLocal(page, "ru");
  await field.fill("Untouched");
  await mic.click();
  await expect(page.locator("html")).toHaveAttribute("data-model", "loading");
  await page.locator("[data-feedback-open]").click();
  await expect(page.locator(".feedback-dialog")).toBeVisible();
  await page.evaluate(() => window.dispatchEvent(new Event("ready-model")));
  await expect(page.locator("html")).toHaveAttribute("data-model", "cancelled");
  expect(await page.evaluate(() => "testStream" in window)).toBe(false);
  await expect(field).toHaveValue("Untouched");
});

test("switching tabs during capture releases the microphone", async ({ page }) => {
  const posts = await recognizer(page);
  await testMic(page);
  const { field, mic } = await openLocal(page, "ru");
  await field.fill("Stay");
  await mic.click();
  await expect(field).toHaveValue("Stay what does");
  await page.evaluate(() => {
    Object.defineProperty(document, "hidden", { value: true });
    document.dispatchEvent(new Event("visibilitychange"));
  });
  await expectReleased(page);
  await expect(field).toHaveValue("Stay");
  expect(posts).toEqual([]);
});

// Keep the real worklet. A deterministic worker lets us test revisions and
// failure paths independently of the model smoke test in tests/preview.
async function recognizer(page: Page, mode = "auto", native = "ru", cold = false, deferFinish = false,
  transcript = { live: "what does", queued: "queued", final: "what does it mean?" }) {
  const posts: string[] = [];
  page.on("request", req => {
    if (req.method() === "POST" && req.url().includes("/api/ai/")) posts.push(req.url());
  });
  await page.addInitScript(({ mode, native, cold, deferFinish, transcript }) => {
    const source = `
      let ready = false;
      self.onmessage = ({ data }) => {
        if (!ready) {
          ready = data.mode === "${mode}" && data.native === "${native}" && data.maxSamples === 2880000;
          if (${cold}) {
            self.postMessage({ type: "download", loaded: 20000000, total: 40000000 });
            self.postMessage({ type: "preparing" });
          } else if (ready) self.postMessage({ type: "cached" });
          self.postMessage({ type: ready ? "ready" : "error" });
        } else if (data === null && ${deferFinish}) self.postMessage({ type: "partial", text: ${JSON.stringify(transcript.queued)}, language: "en" });
        else if (data === null || data === "finish") self.postMessage({ type: "result", text: ${JSON.stringify(transcript.final)} });
        else if (data === "progress") self.postMessage({ type: "partial", text: "what does it", language: "en" });
        else if (data instanceof Float32Array && data.length === 1600)
          self.postMessage({ type: "partial", text: ${JSON.stringify(transcript.live)}, language: "en" });
      };
    `;
    window.Worker = class extends Worker {
      constructor(url: string | URL, options?: WorkerOptions) {
        super(options?.name === "tinyasr" ? URL.createObjectURL(new Blob([source], { type: "text/javascript" })) : url, options);
        if (deferFinish && options?.name === "tinyasr") {
          this.addEventListener("message", event => {
            if (event.data.type === "partial") document.documentElement.dataset.lastPartial = event.data.text;
          });
          window.addEventListener("decode-progress", () => this.postMessage("progress"));
          window.addEventListener("decode-finish", () => this.postMessage("finish"));
        }
      }
    };
  }, { mode, native, cold, deferFinish, transcript });
  return posts;
}

// Hold the decoder after cache verification. Audio must stay in the worklet
// port until the worker has installed the handler for PCM and the final flush.
async function delayedDecoder(page: Page) {
  await testMic(page);
  await page.addInitScript(() => {
    const source = `
      let ready = false, heard = false;
      self.onmessage = ({ data }) => {
        if (data?.maxSamples) self.postMessage({ type: "cached" });
        else if (data === "ready" || data === "error") {
          ready = data === "ready";
          self.postMessage({ type: data });
        } else if (!ready) self.postMessage({ type: "error" });
        else if (data === null) self.postMessage({ type: "result", text: heard ? "First words" : "" });
        else if (data instanceof Float32Array && data.some(sample => sample !== 0)) heard = true;
      };
    `;
    window.Worker = class extends Worker {
      constructor(url: string | URL, options?: WorkerOptions) {
        if (options?.name !== "tinyasr") {
          super(url, options);
          return;
        }
        super(URL.createObjectURL(new Blob([source], { type: "text/javascript" })), options);
        window.addEventListener("decoder-ready", () => this.postMessage("ready"), { once: true });
        window.addEventListener("decoder-error", () => this.postMessage("error"), { once: true });
      }
    };
  });
}

test("records before a cached decoder is ready and preserves speech even if Stop comes first", async ({ page }) => {
  await delayedDecoder(page);
  const { field, mic, stop } = await openLocal(page, "ru");
  await field.fill("Draft");
  await mic.click();
  await expect(stop).toBeVisible();
  await expect(page.locator(".ai-chat-dictation time")).toContainText(/0:0[1-9]/);
  await stop.click();
  await expectReleased(page);
  await page.evaluate(() => window.dispatchEvent(new Event("decoder-ready")));
  await expect(field).toHaveValue("Draft First words");
  await expect(mic).toBeVisible();
});

test("a cached decoder failure releases the early microphone and preserves the draft", async ({ page }) => {
  await delayedDecoder(page);
  const { field, mic, stop } = await openLocal(page, "uk");
  await field.fill("Draft");
  await mic.click();
  await expect(stop).toBeVisible();
  await page.evaluate(() => window.dispatchEvent(new Event("decoder-error")));
  await expectReleased(page);
  await expect(page.getByText(/Could not transcribe/)).toBeVisible();
  await expect(field).toHaveValue("Draft");
});

for (const native of ["ru", "uk"]) {
  test(`Stop ignores late partials and accepts the model's final English and ${native} words`, async ({ page }) => {
    const live = native === "ru" ? "I have a question. А теперь я говорю" : "I have a question. А тепер я говорю";
    const queued = "I have a question. Atiperia Govarup.";
    const final = live + (native === "ru" ? " по-русски." : " українською.");
    const posts = await recognizer(page, "auto", native, false, true, { live, queued, final });
    await testMic(page);
    const { field, mic, stop } = await openLocal(page, native);
    await field.fill("My draft");
    await mic.click();
    await expect(field).toHaveValue("My draft " + live);
    await stop.click();
    await expect(page.locator("html")).toHaveAttribute("data-last-partial", queued);
    await expect(field).toHaveValue("My draft " + live);
    await page.evaluate(() => window.dispatchEvent(new Event("decode-finish")));
    await expect(field).toBeEditable();
    await expect(field).toHaveValue("My draft " + final);
    await expectReleased(page);
    expect(posts).toEqual([]);
  });
}

for (const stalled of [false, true]) {
  test(stalled ? "times out a stalled decoder after Stop" : "keeps decoding while queued audio makes progress after Stop", async ({ page }) => {
    await recognizer(page, "auto", "ru", false, true);
    await testMic(page);
    await page.clock.install();
    const { field, mic, stop } = await openLocal(page, "ru");
    await field.fill("Hello");
    await mic.click();
    await expect(field).toHaveValue("Hello what does");
    await stop.click();
    await expectReleased(page);
    await expect(page.locator("html")).toHaveAttribute("data-last-partial", "queued");
    await expect(field).toHaveValue("Hello what does");
    await page.clock.fastForward(10_000);
    if (!stalled) {
      await page.evaluate(() => window.dispatchEvent(new Event("decode-progress")));
      await expect(page.locator("html")).toHaveAttribute("data-last-partial", "what does it");
      await expect(field).toHaveValue("Hello what does");
    }
    await page.clock.fastForward(7_000);
    if (stalled) {
      await expect(page.getByText(/Could not transcribe/)).toBeVisible();
      await expect(field).toHaveValue("Hello");
    } else {
      await page.evaluate(() => window.dispatchEvent(new Event("decode-finish")));
      await expect(field).toHaveValue("Hello what does it mean?");
    }
    await expect(field).toBeEditable();
  });
}

for (const expanded of [false, true]) {
  test(`the same microphone starts a prepared model in the ${expanded ? "expanded" : "compact"} editor`, async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 680 });
    await recognizer(page, "auto", "uk", true);
    await testMic(page);
    const { field, mic, stop } = await openLocal(page, "uk");
    await field.fill("First\nSecond");
    if (expanded) await page.getByRole("button", { name: "Expand composer" }).click();
    const editor = expanded ? page.getByRole("dialog").locator("textarea") : field;
    await expect(mic).toBeInViewport();
    const position = await mic.boundingBox();
    await mic.click();
    const ready = page.getByText("Ready to dictate. Tap the microphone.");
    await expect(ready).toBeVisible();
    await expect(page.getByRole("button", { name: "Speak", exact: true })).toHaveCount(0);
    await expect(mic).toHaveClass(/dictation-mic-ready/);
    await page.mouse.move(0, 0);
    await expect.poll(() => mic.boundingBox()).toEqual(position);
    expect(await page.evaluate(() => "testStream" in window)).toBe(false);
    await editor.fill("Updated\ndraft");
    await mic.click();
    await expect(ready).toBeHidden();
    await expect(editor).toHaveValue("Updated\ndraft what does");
    await stop.click();
    await expect(editor).toHaveValue("Updated\ndraft what does it mean?");
    await expect(mic).not.toHaveClass(/dictation-mic-ready/);
    await expectReleased(page);
  });
}

for (const expanded of [false, true]) {
  test(`Stop and send waits for the final words in the ${expanded ? "expanded" : "compact"} editor`, async ({ page }) => {
    const posts = await recognizer(page, "auto", "ru", false, true);
    await testMic(page);
    const { field, mic, stop, send } = await openLocal(page, "ru");
    const prefix = expanded ? "One\nTwo " : "";
    if (expanded) {
      await field.fill(prefix);
      await page.getByRole("button", { name: "Expand composer" }).click();
    }
    const editor = expanded ? page.getByRole("dialog").locator("textarea") : field;
    await mic.click();
    await expect(editor).toHaveValue(prefix + "what does");
    await expect(stop).toBeInViewport({ ratio: 1 });
    await expect(send).toBeInViewport({ ratio: 1 });
    const left = (await stop.boundingBox())!;
    expect(left.x + left.width).toBeLessThan((await send.boundingBox())!.x);
    await send.click();
    await expectReleased(page);
    await expect(page.locator("html")).toHaveAttribute("data-last-partial", "queued");
    await expect(send).toBeHidden();
    expect(posts).toEqual([]);
    const final = prefix + "what does it mean?";
    const sent: { content: string; clientMessageId: string }[] = [];
    await page.route("**/api/ai/chats/chat-1/messages", async route => {
      const body = route.request().postDataJSON();
      sent.push(body);
      if (expanded) return route.fulfill({ status: 403, json: { code: "plan_required" } });
      const turn = { clientMessageId: body.clientMessageId, status: "complete" as const };
      const chat = chatDetail([
        chatMessage({ ...turn, id: "sent", sequence: 1, role: "user", content: body.content }),
        chatMessage({ ...turn, id: "reply", sequence: 2, role: "assistant", content: "Got it." }),
      ]);
      await page.route("**/api/ai/chats/chat-1", r => r.fulfill({ json: { chat } }));
      return route.fulfill({ contentType: "text/event-stream",
        body: 'data: {"type":"finish","finishReason":"stop"}\n\ndata: [DONE]\n\n' });
    });
    await page.evaluate(() => window.dispatchEvent(new Event("decode-finish")));
    await expect(page.getByRole("dialog")).toBeHidden();
    if (expanded) {
      // The usual pre-generation denial restores the complete dictated draft.
      await expect(field).toHaveValue(final);
    } else {
      await expect(page.locator(".ai-chat-message.user")).toContainText(final);
      await expect(page.locator(".ai-chat-message.assistant")).toContainText("Got it.");
      await expect(field).toHaveValue("");
    }
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({ content: final, clientMessageId: expect.stringMatching(/^spoken:/) });
    expect(sent[0]).not.toHaveProperty("audio");
    expect(posts.map(url => new URL(url).pathname)).toEqual(["/api/ai/chats/chat-1/messages"]);
  });
}

test("cancelling a pending voice send cannot send this or the next recording", async ({ page }) => {
  const posts = await recognizer(page, "auto", "ru", false, true);
  await testMic(page);
  const { field, mic, stop, send, cancel } = await openLocal(page, "ru");
  await field.fill("Hello");
  await mic.click();
  await expect(field).toHaveValue("Hello what does");
  await send.click();
  await expect(page.locator("html")).toHaveAttribute("data-last-partial", "queued");
  await cancel.click();
  await page.evaluate(() => window.dispatchEvent(new Event("decode-finish")));
  await expect(field).toHaveValue("Hello");
  await mic.click();
  await expect(field).toHaveValue("Hello what does");
  await stop.click();
  await expect(page.locator("html")).toHaveAttribute("data-last-partial", "queued");
  await page.evaluate(() => window.dispatchEvent(new Event("decode-finish")));
  await expect(field).toHaveValue("Hello what does it mean?");
  expect(posts).toEqual([]);
});

for (const final of ["", "x".repeat(4_000)]) {
  test(`voice send keeps the existing draft when the result is ${final ? "too long" : "empty"}`, async ({ page }) => {
    const posts = await recognizer(page, "auto", "ru", false, false, { live: "partial", queued: "", final });
    await testMic(page);
    const { field, mic, send } = await openLocal(page, "ru");
    await field.fill("Keep me");
    await mic.click();
    await expect(field).toHaveValue("Keep me partial");
    await send.click();
    await expect(page.getByText(final ? /Shorten your draft/ : /Could not transcribe/)).toBeVisible();
    await expect(field).toHaveValue("Keep me");
    await expectReleased(page);
    expect(posts).toEqual([]);
  });
}

test("local speech keeps one message ID across retries and loses its marker when deleted", async ({ page }) => {
  const posts = await recognizer(page);
  await testMic(page);
  const sent: { clientMessageId: string; content: string }[] = [];
  await page.route("**/api/ai/chats/chat-1/messages", route => {
    sent.push(route.request().postDataJSON());
    return route.fulfill({ status: 403, json: { code: "plan_required" } });
  });
  const { field, mic, stop } = await openLocal(page, "ru");
  await field.fill("Hello");
  await mic.click();
  await expect(field).toHaveValue("Hello what does");
  await stop.click();
  const draft = "Hello what does it mean?";
  await expect(field).toHaveValue(draft);
  expect(posts).toEqual([]);
  const send = page.getByRole("button", { name: "Send message" });
  for (let attempt = 1; attempt <= 2; attempt++) {
    await send.click();
    await expect.poll(() => sent.length).toBe(attempt);
    await expect(field).toHaveValue(draft);
  }
  expect(sent[0].clientMessageId).toMatch(/^spoken:[a-f0-9-]{36}$/);
  expect(sent[1]).toMatchObject({ content: draft, clientMessageId: sent[0].clientMessageId });
  await field.evaluate(input => (input as HTMLTextAreaElement).setSelectionRange(5, (input as HTMLTextAreaElement).value.length));
  await field.press("Backspace");
  await send.click();
  await expect.poll(() => sent.length).toBe(3);
  expect(sent[2].content).toBe("Hello");
  expect(sent[2].clientMessageId).toMatch(/^[a-f0-9-]{36}$/);
  expect(posts.map(url => new URL(url).pathname)).toEqual(Array(3).fill("/api/ai/chats/chat-1/messages"));
  for (const body of sent) expect(body).not.toHaveProperty("audio");
});

test("shows revisable local text, restores a cancelled draft and never uploads", async ({ page }) => {
  const posts = await recognizer(page);
  await testMic(page);
  const { field, mic, stop, cancel } = await openLocal(page, "ru");
  await field.fill("Hello");
  await mic.click();
  await expect(field).toHaveValue("Hello what does");
  await expect(field).toBeVisible();
  await expect(field).not.toBeEditable();
  await expect(page.getByRole("button", { name: "Send message" })).toBeHidden();
  await cancel.click();
  await expectReleased(page);
  await expect(field).toHaveValue("Hello");
  await mic.click();
  await expect(field).toHaveValue("Hello what does");
  await stop.click();
  await expect(field).toHaveValue("Hello what does it mean?");
  await expectReleased(page);
  await expect(field).toBeEditable();
  expect(posts).toEqual([]);
});

for (const [mode, label] of [["native", "Українська"], ["auto", "Auto Українська + English"]]) {
  test("honors " + label + " in the expanded editor and stops at 3 minutes without sending", async ({ page }) => {
    const posts = await recognizer(page, mode, "uk");
    await testMic(page);
    await page.clock.install();
    const { field, mic } = await openLocal(page, "uk");
    if (mode === "auto") {
      await page.getByRole("button", { name: /Dictation language/ }).click();
      await page.getByRole("button", { name: "Українська", exact: true }).click();
    }
    await field.fill("First\nSecond");
    await page.getByRole("button", { name: "Expand composer" }).click();
    const dialog = page.getByRole("dialog");
    await dialog.getByRole("button", { name: /Dictation language/ }).click();
    await dialog.getByRole("button", { name: label, exact: true }).click();
    await mic.click();
    const editor = dialog.locator("textarea");
    await expect(editor).toHaveValue("First\nSecond what does");
    await editor.press("Control+Enter");
    await expect(dialog).toBeVisible();
    await page.clock.fastForward(125_000);
    await expect(dialog.locator("time")).toHaveText(/2:0[56] \/ 3:00/);
    await page.clock.fastForward(53_000);
    await expect(dialog.getByRole("button", { name: "Stop and send" })).toBeVisible();
    await page.clock.fastForward(2_000);
    await expect(editor).toHaveValue("First\nSecond what does it mean?");
    await expectReleased(page);
    expect(posts).toEqual([]);
  });
}

test("releases a late grant and discards results after cancelling permission", async ({ page }) => {
  const posts = await recognizer(page);
  await testMic(page, "pending");
  const { field, mic, cancel } = await openLocal(page, "ru");
  await field.fill("Unchanged");
  await mic.click();
  await page.waitForFunction(() => "testStream" in window);
  await cancel.click();
  await page.evaluate(() => window.dispatchEvent(new Event("grant")));
  await expectReleased(page);
  await expect(field).toHaveValue("Unchanged");
  await expect(field).toBeEditable();
  expect(posts).toEqual([]);
});

test("does not start capture on model failure or silently retry with Cloudflare", async ({ page }) => {
  const posts = await recognizer(page, "unavailable");
  await testMic(page);
  const { field, mic } = await openLocal(page, "ru");
  await field.fill("Keep me");
  await mic.click();
  await expect(page.getByText(/Could not transcribe/)).toBeVisible();
  expect(await page.evaluate(() => "testStream" in window)).toBe(false);
  await expect(field).toHaveValue("Keep me");
  await expect(field).toBeEditable();
  expect(posts).toEqual([]);
});

test("handles permission denial without touching a draft", async ({ page }) => {
  const posts = await recognizer(page);
  await testMic(page, "denied");
  const { field, mic } = await openLocal(page, "ru");
  await field.fill("Keep me");
  await mic.click();
  await expect(page.getByText(/Allow microphone access/)).toBeVisible();
  await expect(field).toHaveValue("Keep me");
  await expect(field).toBeEditable();
  expect(posts).toEqual([]);
});

test("recovers from unexpected track loss and rejects an overlong final draft", async ({ page }) => {
  const posts = await recognizer(page);
  await testMic(page);
  const { field, mic, stop } = await openLocal(page, "ru");
  await field.fill("Keep");
  await mic.click();
  await expect(field).toHaveValue("Keep what does");
  await page.evaluate(() => (window as Window & { testStream?: MediaStream })
    .testStream?.getAudioTracks()[0].dispatchEvent(new Event("ended")));
  await expectReleased(page);
  await expect(page.getByText(/Could not transcribe/)).toBeVisible();
  await expect(field).toHaveValue("Keep");
  const long = "x".repeat(3990);
  await field.fill(long);
  await mic.click();
  await expect(field).toHaveValue(long + " what does");
  await stop.click();
  await expect(page.getByText(/Shorten your draft/)).toBeVisible();
  await expect(field).toHaveValue(long);
  await expectReleased(page);
  expect(posts).toEqual([]);
});

test("packaged apps use the same local recognizer when the native microphone is supported", async ({ page }) => {
  await page.addInitScript(() => {
    Object.assign(window, {
      Capacitor: { isNativePlatform: () => true },
      unmumbleSupportsDictation: async () => true,
    });
  });
  const posts = await recognizer(page);
  await testMic(page);
  const { field, mic, cancel } = await openLocal(page, "ru");
  await mic.click();
  await expect(field).toHaveValue("what does");
  await expect(page.locator(".ai-chat-dictation small")).toHaveText("Auto · EN");
  await cancel.click();
  await expectReleased(page);
  expect(posts).toEqual([]);
});
