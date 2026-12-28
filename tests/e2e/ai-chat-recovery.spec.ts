import { expect, test, type Page } from "@playwright/test";

const baseTime = "2026-09-01T10:00:00.000Z";

function chatDetail(messages: Array<Record<string, unknown>>) {
  return {
    id: "chat-1",
    title: "Reliability practice",
    explanationLanguage: "ru",
    targetCount: 0,
    messageCount: messages.length,
    createdAt: baseTime,
    updatedAt: baseTime,
    targets: [],
    messages,
  };
}

function chatMessage(input: {
  id: string;
  role: "user" | "assistant";
  sequence: number;
  content: string;
  status: "complete" | "pending" | "failed";
  clientMessageId: string;
  errorCode?: string | null;
  terminal?: Record<string, unknown> | null;
  updatedAt?: string;
}) {
  return {
    ...input,
    errorCode: input.errorCode || null,
    terminal: input.terminal || null,
    createdAt: baseTime,
    updatedAt: input.updatedAt || baseTime,
  };
}

async function mockAuthenticatedChat(
  page: Page,
  getCurrentDetail: () => ReturnType<typeof chatDetail>,
) {
  await page.route("**/api/session", (route) => route.fulfill({
    contentType: "application/json",
    body: JSON.stringify({
      user: { id: "user-1", email: "learner@example.com", name: "Learner" },
    }),
  }));
  await page.route("**/api/ai/chats", (route) => {
    const detail = getCurrentDetail();
    return route.fulfill({
      contentType: "application/json",
      body: JSON.stringify({
        generationConfigured: true,
        chats: [{
          id: detail.id,
          title: detail.title,
          explanationLanguage: detail.explanationLanguage,
          targetCount: detail.targetCount,
          messageCount: detail.messageCount,
          createdAt: detail.createdAt,
          updatedAt: detail.updatedAt,
        }],
      }),
    });
  });
  await page.route("**/api/ai/chats/chat-1", (route) => route.fulfill({
    contentType: "application/json",
    body: JSON.stringify({ chat: getCurrentDetail() }),
  }));
}

test("reports the saved assistant reply by ID only, with cancellation and retry", async ({ page }) => {
  const detail = chatDetail([
    chatMessage({ id: "own", role: "user", sequence: 1, content: "Question", status: "complete", clientMessageId: "turn" }),
    chatMessage({ id: "answer", role: "assistant", sequence: 2, content: "Reply", status: "complete", clientMessageId: "turn" }),
  ]);
  await mockAuthenticatedChat(page, () => detail);
  const requests: unknown[] = [];
  await page.route("**/api/ai/reports", route => {
    requests.push(route.request().postDataJSON());
    return route.fulfill({ status: requests.length === 1 ? 503 : 200, json: { ok: requests.length > 1 } });
  });
  await page.goto("/chat?chat=chat-1");
  const flag = page.getByRole("button", { name: "Report reply" });
  await expect(flag).toHaveCount(1);
  await flag.click();
  await page.locator(".reply-report").getByRole("button", { name: "Cancel" }).click();
  expect(requests).toEqual([]);
  await flag.click();
  const send = page.getByRole("button", { name: "Send report" });
  await send.click();
  await expect(page.getByText("Could not send your report.", { exact: false })).toBeVisible();
  await send.click();
  await expect(page.getByText("Report received. Thank you.")).toBeVisible();
  expect(requests).toEqual(Array(2).fill({ chatId: "chat-1", messageId: "answer" }));
});

test("an interrupted Retry converges to the saved terminal response", async ({ page }) => {
  const user = chatMessage({
    id: "user-message-1",
    role: "user",
    sequence: 1,
    content: "Teach me resilient.",
    status: "complete",
    clientMessageId: "client-turn-1",
  });
  let currentDetail = chatDetail([
    user,
    chatMessage({
      id: "assistant-message-1",
      role: "assistant",
      sequence: 2,
      content: "",
      status: "failed",
      clientMessageId: "client-turn-1",
      errorCode: "provider_timeout",
      terminal: { termination: "provider_error" },
    }),
  ]);
  await mockAuthenticatedChat(page, () => currentDetail);
  await page.route("**/api/ai/chats/chat-1/messages", async (route) => {
    const payload = route.request().postDataJSON() as { clientMessageId: string };
    expect(payload.clientMessageId).toBe("client-turn-1");
    currentDetail = chatDetail([
      user,
      chatMessage({
        id: "assistant-message-1",
        role: "assistant",
        sequence: 2,
        content: "**Resilient** means able to recover quickly.",
        status: "complete",
        clientMessageId: "client-turn-1",
        updatedAt: "2026-09-01T10:01:00.000Z",
      }),
    ]);
    await route.abort("connectionfailed");
  });

  await page.goto("/chat?chat=chat-1");
  await page.getByRole("button", { name: "Retry" }).click();

  await expect(page.getByText("Resilient", { exact: true })).toBeVisible();
  await expect(page.getByText("means able to recover quickly.", { exact: true })).toBeVisible();
  await expect(page.getByText("Ready", { exact: true })).toBeVisible();
  await expect(page.getByText(/live connection was interrupted/i)).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Send message" })).toBeDisabled();
});

test("Stop terminalizes a saved pending turn and leaves the composer usable", async ({ page }) => {
  const user = chatMessage({
    id: "user-message-1",
    role: "user",
    sequence: 1,
    content: "Give me another example.",
    status: "complete",
    clientMessageId: "client-turn-1",
  });
  let currentDetail = chatDetail([
    user,
    chatMessage({
      id: "assistant-message-1",
      role: "assistant",
      sequence: 2,
      content: "",
      status: "pending",
      clientMessageId: "client-turn-1",
    }),
  ]);
  await mockAuthenticatedChat(page, () => currentDetail);
  await page.route("**/api/ai/chats/chat-1/messages/client-turn-1/cancel", async (route) => {
    currentDetail = chatDetail([
      user,
      chatMessage({
        id: "assistant-message-1",
        role: "assistant",
        sequence: 2,
        content: "",
        status: "failed",
        clientMessageId: "client-turn-1",
        errorCode: "generation_cancelled",
        terminal: { termination: "user_cancelled" },
        updatedAt: "2026-09-01T10:01:00.000Z",
      }),
    ]);
    await route.fulfill({ contentType: "application/json", body: JSON.stringify({ cancelled: true }) });
  });

  await page.goto("/chat?chat=chat-1");
  await page.getByRole("button", { name: "Stop response" }).click();

  await expect(page.getByText("You stopped this response. Some changes may already be saved. Press Retry.")).toBeVisible();
  await expect(page.getByText("Ready", { exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Retry" })).toBeEnabled();

  const composer = page.getByLabel("Your practice request");
  await composer.fill("Continue with a shorter example.");
  await expect(page.getByRole("button", { name: "Send message" })).toBeEnabled();
});

test("assistant Markdown keeps loose lists compact", async ({ page }) => {
  const content = [
    "Спасибо! Главное — сначала проверь предложение.",
    "",
    "Если захочешь продолжить, могу:",
    "",
    "- потренировать твои слова упражнениями;",
    "",
    "- добавить или переместить ещё слова;",
    "",
    "- просто разобрать что-нибудь по-английски.",
    "",
    "Что дальше?",
  ].join("\n");
  const currentDetail = chatDetail([
    chatMessage({
      id: "assistant-message-1",
      role: "assistant",
      sequence: 1,
      content,
      status: "complete",
      clientMessageId: "opening:chat-1",
    }),
  ]);
  await mockAuthenticatedChat(page, () => currentDetail);

  await page.goto("/chat?chat=chat-1");

  const message = page.locator('[data-chat-message-id="assistant-message-1"]');
  const markdown = message.locator(".interactive-english-text");
  const list = message.locator("ul");
  const items = message.locator("li");
  await expect(markdown).toHaveCSS("white-space", "normal");
  await expect(list).toHaveCSS("list-style-type", "disc");
  await expect(items).toHaveCount(3);

  const itemGaps = await items.evaluateAll((elements) => elements.slice(1).map((element, index) => {
    const previous = elements[index].getBoundingClientRect();
    const current = element.getBoundingClientRect();
    return current.top - previous.bottom;
  }));
  expect(Math.max(...itemGaps)).toBeLessThanOrEqual(8);
});

test("focus chat keeps messages, history and composer accessible on a small phone", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 670 });
  await mockAuthenticatedChat(page, () => chatDetail([chatMessage({
    id: "m1", role: "user", sequence: 1, content: "When would I say this?", status: "complete", clientMessageId: "c1",
  })]));
  await page.goto("/chat");
  await expect(page.getByText("When would I say this?")).toBeVisible();
  const composer = page.locator(".ai-chat-composer");
  await expect(composer).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
  const nav = await page.locator(".site-primary-links").boundingBox();
  const box = await composer.boundingBox();
  expect(box!.y + box!.height).toBeLessThanOrEqual(nav!.y);
  await page.locator(".ai-chat-mobile-chats").click();
  await expect(page.locator(".ai-chat-sidebar.open .ai-chat-list-item")).toContainText("Reliability practice");
});

for (const [status, code] of [[429, "quota_exhausted"], [403, "plan_required"]] as const) {
  test("chat preserves the unsent draft and skips recovery after " + code, async ({ page }) => {
    const detail = chatDetail([]);
    await mockAuthenticatedChat(page, () => detail);
    const resetAt = Date.UTC(2032, 1, 1);
    await page.route("**/api/ai/chats/chat-1/messages", route => route.fulfill({
      status, json: { code, resetAt, error: "Definitive rejection" },
    }));
    await page.goto("/chat?chat=chat-1");
    const composer = page.getByLabel("Your practice request");
    await composer.fill("Save this draft.");
    let probes = 0;
    page.on("request", req => { if (req.url().endsWith("/api/ai/chats/chat-1")) probes++; });
    await page.getByRole("button", { name: "Send message" }).click();
    const notice = page.locator(".ai-chat-inline-error");
    await expect(notice).toContainText(status === 429 ? "AI usage limit" : "unavailable");
    if (status === 429) await expect(notice).toContainText("2032");
    await expect(composer).toHaveValue("Save this draft.");
    await expect(page.locator("article").getByText("Save this draft.", { exact: true })).toHaveCount(0);
    await expect(page.getByText(/live connection was interrupted/i)).toHaveCount(0);
    expect(probes).toBe(0);
  });
}

test("a downgraded learner can stop a pending reply without a composer or retry", async ({ page }) => {
  const assistant = chatMessage({ id: "assistant", role: "assistant", sequence: 2, content: "",
    status: "pending", clientMessageId: "turn" });
  const detail = chatDetail([chatMessage({ id: "user", role: "user", sequence: 1, content: "Try",
    status: "complete", clientMessageId: "turn" }), assistant]);
  await mockAuthenticatedChat(page, () => detail);
  await page.route("**/api/session", route => route.fulfill({ json: {
    user: { id: "user-1", email: "learner@example.com", name: "Learner", chatLocked: true, subscriptionsVisible: true },
  } }));
  await page.route("**/api/ai/chats/chat-1/messages/turn/cancel", route => {
    Object.assign(assistant, { status: "failed", errorCode: "generation_cancelled" });
    return route.fulfill({ json: { cancelled: true } });
  });
  await page.goto("/chat?chat=chat-1");
  const stop = page.getByRole("button", { name: "Stop response" });
  await stop.click({ timeout: 5000 });
  await expect(page.getByText("The response failed.", { exact: true })).toBeVisible();
  await expect(stop).toHaveCount(0);
  await expect(page.locator(".ai-chat-composer")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Retry" })).toHaveCount(0);
  await expect(page.locator('a[href="/settings#subscription"]')).toContainText("Pro");
});
