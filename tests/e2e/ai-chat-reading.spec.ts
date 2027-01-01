import { expect, test, type Page } from "@playwright/test";
import { chatDetail, chatMessage, mockAuthenticatedChat } from "./helpers/chat";

test.use({ serviceWorkers: "block" });

const question = "Give me examples.";
const first = "Start here.";
const examples = "\n\nAnother example.".repeat(32);
const last = "\n\nEnd of reply.";

async function sendQuestion(page: Page) {
  // Hold the response open so each assertion observes a specific stage of the same turn.
  await page.addInitScript(() => {
    const original = window.fetch;
    window.fetch = async (input, init) => {
      if (input !== "/api/ai/chats/chat-1/messages") return original(input, init);
      sessionStorage.streamClientId = JSON.parse(String(init?.body)).clientMessageId;
      if (new Headers(init?.headers).get("Accept") !== "text/event-stream") throw new Error("Missing stream request");
      const body = new ReadableStream({
        start(controller) {
          const emit = (chunk: object) => controller.enqueue(new TextEncoder().encode("data: " + JSON.stringify(chunk) + "\n\n"));
          emit({ type: "start", messageId: "reply" });
          emit({ type: "text-start", id: "text-1" });
          window.addEventListener("reply-delta", event => {
            emit({ type: "text-delta", id: "text-1", delta: (event as CustomEvent).detail });
          });
          window.addEventListener("reply-finish", event => {
            emit({ type: "text-end", id: "text-1" });
            emit({ type: "finish", finishReason: (event as CustomEvent).detail });
            controller.close();
          }, { once: true });
        },
      });
      return new Response(body, { headers: { "Content-Type": "text/event-stream" } });
    };
  });
  await page.goto("/chat?chat=chat-1");
  await page.locator(".ai-chat-composer textarea").fill(question);
  await page.locator(".ai-chat-send").click();
  // Older streams without activity parts keep the same inline profile throughout.
  await expect(page.locator('.chat-activity[data-activity="waiting"]')).toBeVisible();
  return {
    clientMessageId: await page.evaluate(() => sessionStorage.streamClientId),
    delta: (text: string) => page.evaluate(detail => {
      window.dispatchEvent(new CustomEvent("reply-delta", { detail }));
    }, text),
    finish: (reason: string) => page.evaluate(detail => {
      window.dispatchEvent(new CustomEvent("reply-finish", { detail }));
    }, reason),
  };
}

test("a growing reply keeps its beginning visible and respects manual reading and jump to latest", async ({ page }) => {
  const history = Array.from({ length: 14 }, (_, i) => chatMessage({
    id: "old-" + i, role: "user", sequence: i + 1, content: "Question " + i,
    status: "complete", clientMessageId: "c" + i,
  }));
  let detail = chatDetail(history);
  await mockAuthenticatedChat(page, () => detail);
  const stream = await sendQuestion(page);
  const log = page.getByRole("log");
  const reply = log.locator('[data-chat-message-id="reply"]');
  const start = reply.locator("p").first();
  const jump = page.locator(".ai-chat-jump-latest");
  await stream.delta(first);
  await expect(start).toHaveText(first);
  await expect(start).toBeInViewport({ ratio: 1 });
  await stream.delta(examples);
  await expect(reply.locator("p")).toHaveCount(33);
  await expect(start).toBeInViewport({ ratio: 1 });
  await expect(jump).toBeVisible();
  await expect.poll(async () => {
    const messages = (await log.boundingBox())!;
    const button = (await jump.boundingBox())!;
    return messages.y + messages.height - button.y - button.height;
  }).toBeGreaterThanOrEqual(0);
  const position = await log.evaluate(el => el.scrollTop += 170);
  await expect(start).not.toBeInViewport();
  await stream.delta(last);
  await expect(reply.locator("p").last()).toHaveText(last.trim());
  detail = chatDetail([...history,
    chatMessage({ id: "user", role: "user", sequence: 15, status: "complete", content: question, clientMessageId: stream.clientMessageId }),
    chatMessage({ id: "reply", role: "assistant", sequence: 16, status: "complete", content: first + examples + last, clientMessageId: stream.clientMessageId }),
  ]);
  await stream.finish("stop");
  await expect(page.getByRole("button", { name: "Report reply" })).toHaveCount(1);
  expect(await log.evaluate(el => el.scrollTop)).toBe(position);
  await jump.click();
  await expect(reply.locator("p").last()).toBeInViewport({ ratio: 1 });
  await expect(jump).toBeHidden();
});

test("a late content filter removes the preview before the history request returns", async ({ page }) => {
  await mockAuthenticatedChat(page, () => chatDetail([]));
  const stream = await sendQuestion(page);
  const reply = page.locator('[data-chat-message-id="reply"]');
  await stream.delta(first);
  await expect(reply).toContainText(first);
  let release!: () => void;
  const wait = new Promise<void>(resolve => { release = resolve; });
  await page.route("**/api/ai/chats/chat-1", async route => {
    await wait;
    await route.fulfill({ json: { chat: chatDetail([chatMessage({
      id: "reply", role: "assistant", sequence: 2, status: "failed", content: "", clientMessageId: stream.clientMessageId,
      errorCode: "response_incomplete", terminal: { finishReason: "content-filter" },
    })]) } });
  });
  try {
    await stream.finish("content-filter");
    await expect(reply).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Report reply" })).toHaveCount(0);
  } finally { release(); }
  await expect(page.getByText(/provider stopped this response/)).toBeVisible();
});

test("a saved long answer opens at the beginning even with no previous messages", async ({ page }) => {
  await mockAuthenticatedChat(page, () => chatDetail([chatMessage({
    id: "reply", role: "assistant", sequence: 1, status: "complete",
    content: first + examples + last, clientMessageId: "sent",
  })]));
  await page.goto("/chat?chat=chat-1");
  const log = page.getByRole("log");
  const paragraphs = log.locator("p");
  const jump = page.getByRole("button", { name: "Jump to latest" });
  await expect(jump).toBeVisible();
  await expect(paragraphs.first()).toBeInViewport({ ratio: 1 });
  await expect(paragraphs.last()).not.toBeInViewport();

  // A touch can land between the scroll and React hiding the jump button.
  const lastTop = await log.evaluate(el => {
    el.scrollTop = el.scrollHeight;
    return [...el.querySelectorAll("p")].at(-1)!.getBoundingClientRect().top;
  });
  await expect(jump).toBeHidden();
  expect((await paragraphs.last().boundingBox())!.y).toBeCloseTo(lastTop, 0);
});

test("the jump button floats over the full-height log as the draft grows", async ({ page, isMobile }) => {
  if (isMobile) await page.setViewportSize({ width: 320, height: 680 });
  const detail = chatDetail([chatMessage({
    id: "reply", role: "assistant", sequence: 1, status: "complete",
    content: first + examples + last, clientMessageId: "sent",
  })]);
  await mockAuthenticatedChat(page, () => detail);
  await page.route("**/api/ai/chats", route => route.fulfill({ json: {
    generationConfigured: true, chats: [detail], localDictation: { model: "tinyasr-v10", native: "ru" },
  } }));
  await page.goto("/chat?view=focus&chat=chat-1");
  const composer = page.locator(".ai-chat-composer");
  const region = page.locator(".ai-chat-composer-region");
  const log = page.getByRole("log");
  const reservedSpace = async () => {
    const messages = (await log.boundingBox())!;
    return (await region.boundingBox())!.y - (messages.y + messages.height);
  };
  const jump = page.getByRole("button", { name: "Jump to latest" });
  const language = page.getByRole("button", { name: /Dictation language/ });
  for (const text of ["", "One\nTwo\nThree\nFour"]) {
    await composer.locator("textarea").fill(text);
    await expect(jump).toBeInViewport({ ratio: 1 });
    await expect(language).toBeInViewport({ ratio: 1 });
    await expect.poll(reservedSpace).toBeCloseTo(0, 0);
    await expect.poll(async () => {
      const box = (await jump.boundingBox())!;
      const form = (await composer.boundingBox())!;
      const messages = (await log.boundingBox())!;
      return box.y >= messages.y && box.y + box.height <= messages.y + messages.height
        && Math.abs(box.x + box.width / 2 - form.x - form.width / 2) <= 1;
    }).toBe(true);
  }
  const expand = page.locator(".ai-chat-composer-expand");
  await expect(expand).toBeInViewport({ ratio: 1 });
  const left = (await expand.boundingBox())!;
  expect(left.x + left.width).toBeLessThanOrEqual((await language.boundingBox())!.x);
  await jump.click();
  await expect(jump).toBeHidden();
  await expect.poll(reservedSpace).toBeCloseTo(0, 0);
  await expect(log.locator("p").last()).toBeInViewport({ ratio: 1 });
  await expect(composer.locator("textarea")).toHaveValue("One\nTwo\nThree\nFour");
});

test("wide Markdown tables scroll inside the reply and keep readable columns on a narrow phone", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 680 });
  const content = [
    "| Expression | Meaning | Example | Translation |",
    "| --- | --- | --- | --- |",
    "| Catch up | Get up to date | Let's catch up tomorrow. | Наверстать упущенное |",
  ].join("\n");
  await mockAuthenticatedChat(page, () => chatDetail([chatMessage({
    id: "reply", role: "assistant", sequence: 1, status: "complete", content, clientMessageId: "sent",
  })]));
  await page.goto("/chat?chat=chat-1");
  const table = page.locator(".ai-chat-message table");
  await expect(table.locator("th")).toHaveCount(4);
  expect(await table.evaluate(el => el.scrollWidth > el.clientWidth)).toBe(true);
  expect(await table.locator("td").evaluateAll(cells => cells.every(cell => cell.clientWidth >= 100))).toBe(true);
  expect(await page.getByRole("log").evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
  await table.getByRole("button", { name: "Actions for word Catch", exact: true }).click();
  await expect(page.getByRole("toolbar").locator("blockquote")).toHaveText("Catch");
});
