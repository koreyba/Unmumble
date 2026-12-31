import { expectReleased } from "./helpers/microphone";
import { expect, test, type Page } from "@playwright/test";
import { chatDetail, mockAuthenticatedChat } from "./helpers/chat";

test.use({ serviceWorkers: "block" });

async function open(page: Page, mode: "tone" | "pending" | "denied" | "old" | "disabled" = "tone") {
  await mockAuthenticatedChat(page, () => chatDetail([]), mode !== "disabled");
  await page.addInitScript(mode => {
    if (mode === "old") Object.assign(window, { Capacitor: { isNativePlatform: () => true } });
    // Real MediaRecorder, container decoder and resampler, without a real microphone.
    navigator.mediaDevices.getUserMedia = async () => {
      if (mode === "denied") throw new DOMException("Denied", "NotAllowedError");
      const context = new AudioContext();
      const tone = context.createOscillator();
      const output = context.createMediaStreamDestination();
      tone.connect(output);
      tone.start();
      await context.resume();
      const stream = output.stream;
      Object.assign(window, { testStream: stream });
      if (mode === "pending") {
        await new Promise<void>(resolve => window.addEventListener("grant", () => resolve(), { once: true }));
      }
      return stream;
    };
  }, mode);
  await page.goto("/chat?chat=chat-1&view=focus");
  const field = page.locator(".ai-chat-composer textarea");
  await expect(field).toBeVisible();
  return {
    field,
    mic: page.getByRole("button", { name: /Dictate/ }),
    stop: page.getByRole("button", { name: "Finish dictation" }),
    cancel: page.getByRole("button", { name: "Cancel dictation" }),
  };
}

test("appends speech to an editable draft without sending, then discards a cancelled clip", async ({ page }) => {
  let messages = 0;
  let clips = 0;
  await page.route("**/api/ai/chats/chat-1/messages", route => { messages++; return route.abort(); });
  await page.route("**/api/ai/dictation", route => {
    const body = route.request().postDataJSON();
    expect(Object.keys(body)).toEqual(["audio"]);
    const pcm = Buffer.from(body.audio, "base64");
    expect(pcm.length).toBeGreaterThan(6400);
    expect(pcm.length).toBeLessThanOrEqual(960000);
    expect(pcm.some(byte => byte !== 0)).toBe(true);
    clips++;
    return route.fulfill({ json: { text: "Привет, world!" } });
  });
  const { field, mic, stop, cancel } = await open(page);
  await expect(mic).toHaveAccessibleName("Dictate (up to 30 s)");
  await field.fill("Draft");
  await mic.click();
  await expect(page.locator(".ai-chat-dictation time")).toHaveText(/0:0[1-9] \/ 0:30/);
  await stop.click();
  await expect(field).toHaveValue("Draft Привет, world!");
  await expectReleased(page);
  await field.fill("Revised");
  await mic.click();
  await expect(stop).toBeVisible();
  await cancel.click();
  await expectReleased(page);
  await expect(field).toHaveValue("Revised");
  expect(clips).toBe(1);
  expect(messages).toBe(0);
});

test("sends one receipt, restores it after denial and drops it when the dictated parts are removed", async ({ page }) => {
  let clips = 0;
  await page.route("**/api/ai/dictation", route => {
    clips++;
    return route.fulfill({ json: { text: "clip" + clips, voiceMessageId: "dictation:" + clips } });
  });
  const sent: { clientMessageId: string; content: string }[] = [];
  await page.route("**/api/ai/chats/chat-1/messages", route => {
    sent.push(route.request().postDataJSON());
    return route.fulfill({ status: 403, json: { code: "plan_required" } });
  });
  const { field, mic, stop } = await open(page);
  await field.fill("Start");
  for (const draft of ["Start clip1", "Start clip1 clip2"]) {
    await mic.click();
    await expect(page.getByText(/0:0[1-9]/)).toBeVisible();
    await stop.click();
    await expect(field).toHaveValue(draft);
  }
  const edited = "Start clip1 clip2!";
  await field.press("End");
  await field.press("!");
  await expect(field).toHaveValue(edited);
  const send = page.getByRole("button", { name: "Send message" });
  for (let i = 0; i < 2; i++) {
    await send.click();
    await expect.poll(() => sent.length).toBe(i + 1);
    await expect(field).toHaveValue(edited);
    expect(sent[i]).toMatchObject({ content: edited, clientMessageId: "dictation:2" });
  }
  await field.evaluate(input => (input as HTMLTextAreaElement).setSelectionRange("Start clip1".length, (input as HTMLTextAreaElement).value.length));
  await field.press("Backspace");
  await send.click();
  await expect.poll(() => sent.length).toBe(3);
  await expect(field).toHaveValue("Start clip1");
  expect(sent[2].clientMessageId).toBe("dictation:1");
  await field.evaluate(input => (input as HTMLTextAreaElement).setSelectionRange("Start".length, (input as HTMLTextAreaElement).value.length));
  await field.press("Backspace");
  await send.click();
  await expect.poll(() => sent.length).toBe(4);
  expect(sent[3].clientMessageId).not.toContain("dictation:");
  expect(clips).toBe(2);
});

for (const mode of ["compact", "expanded"]) {
  test("replacing a whole dictation clears attribution despite matching punctuation in " + mode, async ({ page }) => {
    const text = "One\nTwo\nHello.";
    await page.route("**/api/ai/dictation", route => route.fulfill({
      json: { text, voiceMessageId: "dictation:original" },
    }));
    await page.route("**/api/ai/chats/chat-1/messages", route => route.fulfill({
      status: 403, json: { code: "plan_required" },
    }));
    const { field, mic, stop } = await open(page);
    await mic.click();
    await expect(page.getByText(/0:0[1-9]/)).toBeVisible();
    await stop.click();
    await expect(field).toHaveValue(text);
    if (mode === "expanded") await page.getByRole("button", { name: "Expand composer" }).click();
    const editor = mode === "expanded" ? page.getByRole("dialog") : page.locator(".ai-chat-composer");
    const textarea = editor.locator("textarea");
    await textarea.selectText();
    await page.keyboard.insertText("Something else.");
    await expect(textarea).toHaveValue("Something else.");
    const sent = page.waitForRequest("**/api/ai/chats/chat-1/messages");
    await editor.getByRole("button", { name: "Send message" }).click();
    expect((await sent).postDataJSON().clientMessageId).not.toContain("dictation:");
  });
}

test("keeps the existing draft when microphone permission is denied", async ({ page }) => {
  const { field, mic } = await open(page, "denied");
  await field.fill("Keep me");
  await mic.click();
  await expect(page.getByText(/Allow microphone access/)).toBeVisible();
  await expect(field).toHaveValue("Keep me");
  await expect(mic).toBeEnabled();
});

for (const mode of ["old", "disabled"] as const) {
  test("hides dictation for " + mode + " installations", async ({ page }) => {
    const { mic, field } = await open(page, mode);
    await expect(mic).toHaveCount(0);
    await expect(field).toBeEditable();
  });
}

test("releases a late microphone grant after cancellation without uploading", async ({ page }) => {
  let uploaded = false;
  await page.route("**/api/ai/dictation", route => { uploaded = true; return route.abort(); });
  const { field, mic, cancel } = await open(page, "pending");
  await mic.click();
  await expect(page.getByText("Waiting for microphone…")).toBeVisible();
  await page.waitForFunction(() => "testStream" in window);
  await cancel.click();
  await page.evaluate(() => window.dispatchEvent(new Event("grant")));
  await expectReleased(page);
  await expect(field).toBeEditable();
  expect(uploaded).toBe(false);
});

test("cancelling during transcription discards a late response in the expanded editor", async ({ page }) => {
  const { field, mic, stop } = await open(page);
  const draft = "My first line\nSecond line\nThird line";
  await field.fill(draft);
  await page.getByRole("button", { name: "Expand composer" }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog).toBeVisible();
  // Simulate native transport which cannot abort an already dispatched request.
  await page.evaluate(() => {
    const original = window.fetch;
    window.fetch = (input, init) => input === "/api/ai/dictation" ? new Promise<Response>(resolve => {
      window.addEventListener("reply", () => resolve(Response.json({ text: "late" })), { once: true });
      Object.assign(window, { dispatched: true });
    }) : original(input, init);
  });
  await mic.click();
  await expect(dialog.getByText(/0:0[1-9]/)).toBeVisible();
  await stop.click();
  await page.waitForFunction(() => "dispatched" in window);
  await page.keyboard.press("Escape");
  await expect(dialog).toBeVisible();
  await dialog.locator("textarea").fill("Revised");
  await page.evaluate(() => window.dispatchEvent(new Event("reply")));
  await expect(dialog.locator("textarea")).toHaveValue("Revised");
  await expectReleased(page);
});

test("shows rate limiting and keeps typing available", async ({ page }) => {
  await page.route("**/api/ai/dictation", route => route.fulfill({ status: 429 }));
  const { field, mic, stop } = await open(page);
  await field.fill("Keep me");
  await mic.click();
  await expect(page.getByText(/0:0[1-9]/)).toBeVisible();
  await stop.click();
  await expect(page.getByText(/AI usage limit/)).toBeVisible();
  await expect(field).toHaveValue("Keep me");
  await expectReleased(page);
});

test("opening the chat list releases the microphone without uploading", async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 740 });
  let clips = 0;
  await page.route("**/api/ai/dictation", route => { clips++; return route.abort(); });
  const { field, mic, stop } = await open(page);
  await field.fill("Kept");
  await mic.click();
  await expect(stop).toBeVisible();
  await page.locator(".ai-chat-mobile-chats").click();
  await expectReleased(page);
  await page.locator(".ai-chat-sidebar-close").click();
  await expect(mic).toBeVisible();
  await expect(field).toHaveValue("Kept");
  expect(clips).toBe(0);
});

test("keyboard focus stays inside the expanded editor during dictation", async ({ page }) => {
  const { field, mic, stop, cancel } = await open(page);
  await field.fill("One\nTwo\nThree");
  await page.getByRole("button", { name: "Expand composer" }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.locator("textarea")).toBeFocused();
  await mic.press("Enter");
  await expect(stop).toBeVisible();
  await expect(cancel).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(stop).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(dialog.getByRole("button", { name: "Stop and send" })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(dialog).toBeVisible();
  await expect(mic).toBeFocused();
  await expectReleased(page);
});

for (const [locale, send] of [["ru", "Отправить сообщение"], ["uk", "Надіслати повідомлення"]]) {
  test("expanded actions fit on narrow screens in " + locale, async ({ page }) => {
    await page.addInitScript(lang => localStorage.setItem("unmumble:interface-language", lang), locale);
    await page.setViewportSize({ width: 320, height: 640 });
    const { field } = await open(page);
    await field.fill("One\nTwo\nThree");
    await page.locator(".ai-chat-composer-expand").click();
    const dialog = page.getByRole("dialog");
    const submit = dialog.getByRole("button", { name: send, exact: true });
    await expect(submit).toBeVisible();
    await expect(dialog.locator("footer .ai-chat-composer-actions button")).toHaveCount(2);
    for (const width of [320, 360]) {
      await page.setViewportSize({ width, height: 640 });
      await expect.poll(() => submit.evaluate(button => button.getBoundingClientRect().right)).toBeLessThanOrEqual(width);
    }
  });
}

test("opening a separate modal discards the recording before upload", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  let clips = 0;
  await page.route("**/api/ai/dictation", route => { clips++; return route.abort(); });
  const { mic, stop } = await open(page);
  await mic.click();
  await expect(stop).toBeVisible();
  await page.locator("[data-feedback-open]").click();
  await expect(page.locator(".feedback-dialog")).toBeVisible();
  await expectReleased(page);
  expect(clips).toBe(0);
});
