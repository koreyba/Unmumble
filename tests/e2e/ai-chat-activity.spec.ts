import { expect, test, type Page } from "@playwright/test";
import { chatActivities } from "../../lib/ai-chat/activity/contract";
import { activityCopy, activityLabels } from "../../lib/ai-chat/activity/copy";
import en from "../../locales/en.json" with { type: "json" };
import uk from "../../locales/uk.json" with { type: "json" };
import ru from "../../locales/ru.json" with { type: "json" };
import { chatDetail, chatMessage, mockAuthenticatedChat } from "./helpers/chat";

test.use({ serviceWorkers: "block" });

async function open(page: Page, holdStart = false, nativeLanguage?: string, waitForCaption = true) {
  let detail = chatDetail([]);
  await mockAuthenticatedChat(page, () => detail, false, nativeLanguage);
  await page.addInitScript(hold => {
    const original = window.fetch;
    window.fetch = async (input, init) => {
      if (input !== "/api/ai/chats/chat-1/messages") return original(input, init);
      sessionStorage.streamClientId = JSON.parse(String(init?.body)).clientMessageId;
      return new Response(new ReadableStream({
        start(controller) {
          const emit = (chunk: object) => controller.enqueue(new TextEncoder().encode(
            "data: " + JSON.stringify(chunk) + "\n\n"));
          const dispatch = (event: Event) => {
            const chunk = (event as CustomEvent).detail;
            emit(chunk);
            if (chunk.type === "finish") {
              window.removeEventListener("chat-event", dispatch);
              controller.close();
            }
          };
          if (!hold) {
            emit({ type: "start", messageId: "reply" });
            emit({ type: "data-activity", data: "waiting", transient: true });
          }
          window.addEventListener("chat-event", dispatch);
        },
      }), { headers: { "Content-Type": "text/event-stream" } });
    };
  }, holdStart);
  const send = async (chunk: object) => page.evaluate(detail => {
    window.dispatchEvent(new CustomEvent("chat-event", { detail }));
  }, chunk);
  await page.goto("/chat?chat=chat-1");
  await page.locator(".ai-chat-composer textarea").fill("Give me some practice.");
  await page.locator(".ai-chat-send").click();
  const cue = page.locator(".chat-activity");
  if (waitForCaption) await expect(cue).toHaveAttribute("data-activity", "waiting");
  else await expect(cue).toBeAttached();
  const clientMessageId = await page.evaluate(() => sessionStorage.streamClientId);
  return {
    cue, send,
    phase: (data: string) => send({ type: "data-activity", data, transient: true }),
    save(status: "failed" | "complete") {
      detail = chatDetail([
        chatMessage({ id: "question", role: "user", sequence: 1, status: "complete", clientMessageId,
          content: "Give me some practice." }),
        chatMessage({
          id: "reply", role: "assistant", sequence: 2, status, clientMessageId,
          content: status === "complete" ? "Try this." : "",
          errorCode: status === "failed" ? "generation_cancelled" : null,
        }),
      ]);
    },
  };
}

async function openWithClock(page: Page, holdStart = false) {
  await page.clock.install();
  const chat = await open(page, holdStart);
  await page.clock.pauseAt(new Date(await page.evaluate(() => Date.now()) + 3000));
  return chat;
}

test("activity follows the stream even after visible prose, then disappears from history", async ({ page }) => {
  const { cue, send, phase, save } = await openWithClock(page, true);
  const profile = await cue.locator("svg").elementHandle();
  const movement = await cue.locator("svg").evaluate(svg => {
    const animations = svg.getAnimations({ subtree: true });
    const sample = (ms: number) => {
      for (const animation of animations) {
        animation.pause();
        animation.currentTime = ms;
      }
      return svg.querySelector(".scratch")!.getBoundingClientRect();
    };
    const start = sample(0);
    const end = sample(380);
    for (const animation of animations) animation.play();
    return Math.hypot(end.x - start.x, end.y - start.y);
  });
  expect(movement).toBeGreaterThan(2);
  await send({ type: "start", messageId: "reply" });
  await phase("waiting");
  await send({ type: "text-start", id: "text-1" });
  for (const action of ["vocabulary", "progress", "waiting", "not a public activity"]) {
    await phase(action);
    await expect(cue).toHaveAttribute("data-activity", "waiting");
  }
  expect(await profile?.evaluate(el => el.isConnected)).toBe(true);
  await phase("tool");
  await expect(cue).toHaveAttribute("data-activity", "tool");
  await phase("waiting");
  await page.clock.runFor(2000);
  await expect(cue.locator("svg")).toHaveAttribute("data-icon", "waiting");
  await phase("writing");
  await send({ type: "text-delta", id: "text-1", delta: "Try this." });
  const text = page.locator('[data-chat-message-id="reply"]');
  await page.clock.runFor(2000);
  await expect(text).toHaveText("Try this.");
  await expect(cue).toHaveAttribute("data-activity", "writing");
  await phase("exercise");
  await page.clock.runFor(2000);
  await expect(cue).toHaveAttribute("data-activity", "exercise");
  await expect(cue).toHaveAttribute("aria-hidden", "true");
  await expect(cue).toBeInViewport();
  await expect(page.locator(".chat-activity-label")).toHaveText(en[activityLabels.exercise]);
  await expect(text).toHaveText("Try this.");
  await phase("finishing");
  await expect(cue).toHaveAttribute("data-activity", "exercise");
  // Finish just before a rotation. Keep the same caption for two full seconds.
  await page.clock.runFor(4500);
  const caption = await cue.innerText();
  save("complete");
  await send({ type: "text-end", id: "text-1" });
  await send({ type: "finish", finishReason: "stop" });
  await expect(page.getByRole("button", { name: "Stop response" })).toBeHidden();
  await expect(text).toHaveText("Try this.");
  await expect(page.locator(".chat-activity-label")).toHaveCount(0);
  await page.clock.runFor(1999);
  await expect(cue).toHaveText(caption);
  await expect(cue.locator("svg")).toHaveAttribute("data-icon", "exercise");
  await page.clock.runFor(1);
  await expect(cue).toHaveCount(0);
  await expect(text).toHaveText("Try this.");
});

test("reduced motion keeps the icon still and Stop removes the current phase", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  const { cue, phase, save } = await open(page);
  await phase("tool");
  await expect(cue).toHaveAttribute("data-activity", "tool");
  const caption = await cue.innerText();
  expect(await cue.evaluate(el => el.getAnimations({ subtree: true }).length)).toBe(0);
  await page.getByRole("button", { name: "Exercises", exact: true }).click();
  await page.getByRole("button", { name: "Choose from a list" }).click();
  const composer = page.getByLabel("Your practice request");
  await expect(composer).toHaveValue(/dropdown/i);
  const draft = await composer.inputValue();
  await expect(cue).toHaveText(caption);
  save("failed");
  await page.route("**/messages/*/cancel", route => route.fulfill({ json: { ok: true } }));
  await page.getByRole("button", { name: "Stop response" }).click();
  await expect(cue).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Retry" })).toBeVisible();
  await expect(composer).toHaveValue(draft);
});

test("only the latest activity replaces a readable caption, with no backlog", async ({ page }) => {
  const { cue, phase, send, save } = await openWithClock(page);
  const label = page.locator(".chat-activity-label");
  await phase("tool");
  await expect(cue).toHaveAttribute("data-activity", "tool");
  const hammer = await cue.innerText();
  await page.clock.runFor(200);
  await phase("thinking");
  await page.clock.runFor(800);
  await phase("waiting");
  await page.clock.runFor(800);
  await phase("exercise");
  await page.clock.runFor(199);
  await expect(cue).toHaveText(hammer);
  await expect(label).toHaveText(en[activityLabels.tool]);
  await page.clock.runFor(1);
  await expect(cue).toHaveAttribute("data-activity", "exercise");
  await expect(label).toHaveText(en[activityLabels.exercise]);
  const flask = await cue.innerText();

  // Returning to the visible action cancels a pending change without restarting its clock.
  await page.clock.runFor(300);
  await phase("writing");
  await page.clock.runFor(500);
  await phase("exercise");
  await page.clock.runFor(4199);
  await expect(cue).toHaveText(flask);
  await page.clock.runFor(1);
  await expect(cue).not.toHaveText(flask);
  const nextFlask = await cue.innerText();
  await phase("thinking");
  await page.clock.runFor(1999);
  await expect(cue).toHaveText(nextFlask);
  await page.clock.runFor(1);
  await expect(cue).toHaveAttribute("data-activity", "thinking");

  // Finish discards a pending phase and keeps the just-displayed caption.
  await page.clock.runFor(2500);
  await phase("writing");
  await expect(cue).toHaveAttribute("data-activity", "writing");
  const writing = await cue.innerText();
  await phase("tool");
  save("complete");
  await send({ type: "finish", finishReason: "stop" });
  await expect(page.getByRole("button", { name: "Stop response" })).toBeHidden();
  await page.clock.runFor(1999);
  await expect(cue).toHaveText(writing);
  await page.clock.runFor(1);
  await expect(cue).toHaveCount(0);
  await page.clock.runFor(7000);
  await expect(cue).toHaveCount(0);
});

test("each phase draws its own captions every five seconds with a stable accessible label", async ({ page }) => {
  const { cue, phase } = await openWithClock(page);
  const status = page.locator(".chat-activity-label");
  // The initial profile is already past its minimum. Subsequent captions start at zero.
  for (const [index, name] of [...chatActivities.slice(1), chatActivities[0]].entries()) {
    if (index > 0) await page.clock.runFor(2000);
    await phase(name);
    await expect(cue).toHaveAttribute("data-activity", name);
    const choices = activityCopy[name].map(key => en[key]);
    const caption = await cue.innerText();
    expect(choices).toContain(caption);
    await page.clock.runFor(4999);
    await expect(cue).toHaveText(caption);
    await page.clock.runFor(1);
    await expect(cue).not.toHaveText(caption);
    const next = await cue.innerText();
    expect(choices).toContain(next);
    const icon = next === en["chat.activity.scratch"] ? "waiting" : name;
    await expect(cue.locator("svg")).toHaveAttribute("data-icon", icon);
    await expect(cue).toHaveAttribute("data-activity", name);
    await expect(status).toHaveText(en[activityLabels[name]]);
  }
  const setHidden = (hidden: boolean) => page.evaluate(value => {
    Object.defineProperty(document, "hidden", { configurable: true, value });
    document.dispatchEvent(new Event("visibilitychange"));
  }, hidden);
  const beforeHide = await cue.innerText();
  await setHidden(true);
  await page.clock.runFor(9000);
  await expect(cue).toHaveText(beforeHide);
  await setHidden(false);
  await page.clock.runFor(4999);
  await expect(cue).toHaveText(beforeHide);
  await page.clock.runFor(1);
  await expect(cue).not.toHaveText(beforeHide);

  await page.emulateMedia({ reducedMotion: "reduce" });
  const held = await cue.innerText();
  await page.clock.runFor(9000);
  await expect(cue).toHaveText(held);
});

test("a delayed catalog starts the first visible caption on the latest phase", async ({ page }) => {
  const release = Promise.withResolvers<void>();
  await page.route("**/locales/uk.json", async route => {
    await release.promise;
    await route.fulfill({ json: uk });
  });
  const { cue, phase, send } = await open(page, false, "uk", false);
  await phase("writing");
  await send({ type: "text-start", id: "text" });
  await send({ type: "text-delta", id: "text", delta: "Try this." });
  await phase("exercise");
  await expect(page.locator('[data-chat-message-id="reply"]')).toHaveText("Try this.");
  await expect(page.locator(".chat-activity-label")).toHaveCount(0);
  await expect(cue).toHaveText("");
  release.resolve();
  await expect(cue).not.toHaveText("");
  expect(activityCopy.exercise.map(key => uk[key])).toContain(await cue.innerText());
  await expect(page.locator(".chat-activity-label")).toHaveText(uk[activityLabels.exercise]);
});

test("a turn started in the background only draws a caption when visible", async ({ page }) => {
  await page.addInitScript(() => Object.defineProperty(document, "hidden", { configurable: true, value: true }));
  const { cue, phase } = await open(page, false, undefined, false);
  await phase("tool");
  await expect(cue).toHaveText("");
  await page.evaluate(() => {
    Object.defineProperty(document, "hidden", { configurable: true, value: false });
    document.dispatchEvent(new Event("visibilitychange"));
  });
  await expect(cue).not.toHaveText("");
  expect(activityCopy.tool.map(key => en[key])).toContain(await cue.innerText());
});

test("a missing description in an older catalog uses the correct screen reader language", async ({ page }) => {
  const partial: Record<string, string> = { ...uk };
  delete partial[activityLabels.waiting];
  await page.route("**/locales/uk.json", route => route.fulfill({ json: partial }));
  const { cue } = await open(page, false, "uk");
  await expect(cue).toHaveAttribute("lang", "uk");
  await expect(page.locator(".chat-activity-label")).toHaveText(en[activityLabels.waiting]);
  await expect(page.locator(".chat-activity-label")).toHaveAttribute("lang", "en");
});

test("native captions and exercise drafts use the account language even in an older chat", async ({ page }) => {
  let catalogs = 0;
  page.on("request", request => {
    if (new URL(request.url()).pathname === "/locales/uk.json") catalogs++;
  });
  // This chat was created in Russian. Its interface stays in English.
  const { cue } = await open(page, false, "uk-UA");
  await expect(cue).toHaveAttribute("lang", "uk");
  expect(activityCopy.waiting.map(key => uk[key])).toContain(await cue.innerText());
  await expect(page.locator(".chat-activity-label")).toHaveText(uk[activityLabels.waiting]);
  const draft = page.getByLabel("Your practice request");
  await draft.fill("Keep this English text.");
  const button = page.getByRole("button", { name: "Exercises", exact: true });
  await button.click();
  await page.getByRole("button", { name: en["exercise.gap-select"] }).click();
  await expect(draft).toHaveValue(uk["exercise.ask.gap-select"] + "\nKeep this English text.");
  await button.click();
  await page.getByRole("button", { name: en["exercise.suggest"] }).click();
  await expect(draft).toHaveValue(uk["exercise.ask.suggest"] + "\n" + uk["exercise.ask.gap-select"] + "\nKeep this English text.");
  expect(catalogs).toBe(1);
});

test("an unsupported native language falls back to the current interface without a catalog request", async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("unmumble:interface-language", "ru"));
  const requests: string[] = [];
  page.on("request", request => requests.push(new URL(request.url()).pathname));
  const { cue } = await open(page, false, "ja");
  await expect(cue).toHaveAttribute("lang", "ru");
  expect(activityCopy.waiting.map(key => ru[key])).toContain(await cue.innerText());
  await page.getByRole("button", { name: ru["exercise.picker"], exact: true }).click();
  await page.getByRole("button", { name: ru["exercise.flashcards"], exact: true }).click();
  await expect(page.locator(".ai-chat-composer textarea")).toHaveValue(ru["exercise.ask.flashcards"]);
  expect(requests).not.toContain("/locales/ja.json");
});

test("a new send replaces the final caption immediately and continues the base queue", async ({ page }) => {
  await page.clock.install();
  const detail = chatDetail([]);
  await mockAuthenticatedChat(page, () => detail);
  const releases = Array.from({ length: 3 }, () => Promise.withResolvers<void>());
  let index = 0;
  await page.route("**/api/ai/chats/chat-1/messages", async route => {
    const turn = index++;
    const { clientMessageId, content } = route.request().postDataJSON();
    await releases[turn].promise;
    const id = "reply-" + turn;
    const answer = "Answer " + turn;
    detail.messages.push(
      chatMessage({ id: "question-" + turn, role: "user", sequence: turn * 2 + 1,
        content, status: "complete", clientMessageId }),
      chatMessage({ id, role: "assistant", sequence: turn * 2 + 2,
        content: answer, status: "complete", clientMessageId }),
    );
    detail.messageCount = detail.messages.length;
    const parts = [
      { type: "start", messageId: id }, { type: "text-start", id },
      { type: "text-delta", id, delta: answer }, { type: "text-end", id },
      { type: "finish", finishReason: "stop" },
    ];
    await route.fulfill({ contentType: "text/event-stream",
      body: parts.map(part => "data: " + JSON.stringify(part) + "\n\n").join("") });
  });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/chat?chat=chat-1");
  await page.clock.pauseAt(new Date(await page.evaluate(() => Date.now()) + 1000));
  const captions = new Set<string>();
  const cue = page.locator(".chat-activity");
  for (const [turn, release] of releases.entries()) {
    await page.locator(".ai-chat-composer textarea").fill("Question " + turn);
    await page.locator(".ai-chat-send").click();
    try {
      // Let the SDK publish the new message list after a rapid send.
      await page.clock.runFor(50);
      await expect(cue).toHaveAttribute("data-activity", "waiting");
      const caption = await cue.innerText();
      captions.add(caption);
      // The preceding turn's timer cannot clear this turn.
      await page.clock.runFor(2000);
      await expect(cue).toHaveText(caption);
    } finally { release.resolve(); }
    await expect(page.locator('[data-chat-message-id="reply-' + turn + '"]')).toHaveText("Answer " + turn);
    await expect(page.locator(".ai-chat-send")).toBeVisible();
    await expect(cue).toBeVisible();
  }
  expect(captions.size).toBe(3);
});
