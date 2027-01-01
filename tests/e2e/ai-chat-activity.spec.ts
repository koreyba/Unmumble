import { expect, test, type Page } from "@playwright/test";
import { chatDetail, chatMessage, mockAuthenticatedChat } from "./helpers/chat";

test.use({ serviceWorkers: "block" });

async function open(page: Page) {
  let detail = chatDetail([]);
  await mockAuthenticatedChat(page, () => detail);
  await page.addInitScript(() => {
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
          emit({ type: "start", messageId: "reply" });
          emit({ type: "data-activity", data: "waiting", transient: true });
          window.addEventListener("chat-event", dispatch);
        },
      }), { headers: { "Content-Type": "text/event-stream" } });
    };
  });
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
  const { cue, send, phase, save } = await open(page);
  await phase("vocabulary");
  await expect(cue).toHaveText("Digging through your vocabulary…");
  await expect(cue).toBeInViewport();
  await phase("not a public activity");
  await expect(cue).toHaveText("Digging through your vocabulary…");
  await phase("writing");
  await send({ type: "text-start", id: "text-1" });
  await send({ type: "text-delta", id: "text-1", delta: "Try this." });
  const text = page.locator('[data-chat-message-id="reply"]');
  await expect(text).toHaveText("Try this.");
  await expect(cue).toHaveText("Putting thoughts into words…");
  await phase("exercise");
  await expect(cue).toHaveAttribute("data-activity", "exercise");
  await expect(cue).toHaveAttribute("aria-hidden", "true");
  await expect(cue).toBeInViewport();
  await expect(page.locator(".ai-chat-generation-status")).toHaveText("Brewing an exercise…");
  await expect(text).toHaveText("Try this.");
  await phase("finishing");
  await expect(cue).toHaveText("Adding the finishing touches…");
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
  await expect(cue).toHaveText("Hammering away…");
  expect(await cue.evaluate(el => el.getAnimations({ subtree: true }).length)).toBe(0);
  await page.getByRole("button", { name: "Exercises", exact: true }).click();
  await page.getByRole("button", { name: "Choose from a list" }).click();
  const composer = page.getByLabel("Your practice request");
  await expect(composer).toHaveValue(/dropdown/i);
  const draft = await composer.inputValue();
  await expect(cue).toHaveText("Hammering away…");
  save("failed");
  await page.route("**/messages/*/cancel", route => route.fulfill({ json: { ok: true } }));
  await page.getByRole("button", { name: "Stop response" }).click();
  await expect(cue).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Retry" })).toBeVisible();
  await expect(composer).toHaveValue(draft);
});

test("time rotates only captions within a phase and never repeats announcements", async ({ page }) => {
  await page.clock.install();
  const { cue, phase } = await open(page);
  await phase("thinking");
  await expect(cue).toHaveAttribute("data-activity", "thinking");
  const status = page.locator(".ai-chat-generation-status");
  await expect(status).toHaveText("Pondering…");
  const captions = new Set();
  for (let index = 0; index < 4; index++) {
    const previous = await cue.innerText();
    captions.add(previous);
    const icon = previous === "Scratching my head…" ? "waiting" : "thinking";
    await expect(cue.locator("svg")).toHaveAttribute("data-icon", icon);
    await page.clock.runFor(5100);
    await expect(cue).not.toHaveText(previous);
    await expect(cue).toHaveAttribute("data-activity", "thinking");
    await expect(status).toHaveText("Pondering…");
  }
  expect(captions.size).toBe(4);
  await page.emulateMedia({ reducedMotion: "reduce" });
  const held = await cue.innerText();
  await page.clock.fastForward(5500);
  await expect(cue).toHaveText(held);
});
