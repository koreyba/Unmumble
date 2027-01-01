import { expect, test, type Page } from "@playwright/test";
import { chatActivities } from "../../lib/ai-chat/activity/contract";
import { activityCopy, activityLabels } from "../../lib/ai-chat/activity/copy";
import en from "../../locales/en.json" with { type: "json" };
import { chatDetail, chatMessage, mockAuthenticatedChat } from "./helpers/chat";

test.use({ serviceWorkers: "block" });

async function open(page: Page, holdStart = false) {
  let detail = chatDetail([]);
  await mockAuthenticatedChat(page, () => detail);
  await page.addInitScript(hold => {
    const original = window.fetch;
    window.fetch = async (input, init) => {
      if (input !== "/api/ai/chats/chat-1/messages") return original(input, init);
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
  await expect(cue).toHaveAttribute("data-activity", "waiting");
  return {
    cue, send,
    phase: (data: string) => send({ type: "data-activity", data, transient: true }),
    save(status: "failed" | "complete") {
      detail = chatDetail([chatMessage({
        id: "reply", role: "assistant", sequence: 2, status, clientMessageId: "sent",
        content: status === "complete" ? "Try this." : "",
        errorCode: status === "failed" ? "generation_cancelled" : null,
      })]);
    },
  };
}

test("activity follows the stream even after visible prose, then disappears from history", async ({ page }) => {
  const { cue, send, phase, save } = await open(page, true);
  const profile = await cue.locator("svg").elementHandle();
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
  await expect(cue.locator("svg")).toHaveAttribute("data-icon", "waiting");
  await phase("writing");
  await send({ type: "text-delta", id: "text-1", delta: "Try this." });
  const text = page.locator('[data-chat-message-id="reply"]');
  await expect(text).toHaveText("Try this.");
  await expect(cue).toHaveAttribute("data-activity", "writing");
  await phase("exercise");
  await expect(cue).toHaveAttribute("data-activity", "exercise");
  await expect(cue).toHaveAttribute("aria-hidden", "true");
  await expect(cue).toBeInViewport();
  await expect(page.locator(".ai-chat-generation-status")).toHaveText(en[activityLabels.exercise]);
  await expect(text).toHaveText("Try this.");
  await phase("finishing");
  await expect(cue).toHaveAttribute("data-activity", "exercise");
  save("complete");
  await send({ type: "text-end", id: "text-1" });
  await send({ type: "finish", finishReason: "stop" });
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

test("each phase draws its own captions every three seconds with a stable accessible label", async ({ page }) => {
  await page.clock.install();
  const { cue, phase } = await open(page);
  await page.clock.pauseAt(new Date(await page.evaluate(() => Date.now()) + 5000));
  const status = page.locator(".ai-chat-generation-status");
  // Move off the initial profile before checking individual intervals.
  for (const name of [...chatActivities.slice(1), chatActivities[0]]) {
    await phase(name);
    await expect(cue).toHaveAttribute("data-activity", name);
    const choices = activityCopy[name].map(key => en[key]);
    const caption = await cue.innerText();
    expect(choices).toContain(caption);
    await page.clock.runFor(2999);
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
  await page.clock.runFor(2999);
  await expect(cue).toHaveText(beforeHide);
  await page.clock.runFor(1);
  await expect(cue).not.toHaveText(beforeHide);

  await page.emulateMedia({ reducedMotion: "reduce" });
  const held = await cue.innerText();
  await page.clock.runFor(9000);
  await expect(cue).toHaveText(held);
});

test("three consecutive sends in one conversation continue the base queue", async ({ page }) => {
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
  const captions = new Set<string>();
  const cue = page.locator(".chat-activity");
  for (const [turn, release] of releases.entries()) {
    await page.locator(".ai-chat-composer textarea").fill("Question " + turn);
    await page.locator(".ai-chat-send").click();
    try {
      await expect(cue).toHaveAttribute("data-activity", "waiting");
      captions.add(await cue.innerText());
    } finally { release.resolve(); }
    await expect(cue).toHaveCount(0);
    await expect(page.locator('[data-chat-message-id="reply-' + turn + '"]')).toHaveText("Answer " + turn);
  }
  expect(captions.size).toBe(3);
});
