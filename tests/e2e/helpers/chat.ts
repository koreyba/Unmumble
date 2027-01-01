import { type Page } from "@playwright/test";

const baseTime = "2026-09-01T10:00:00.000Z";

export function chatDetail(messages: Array<Record<string, unknown>>) {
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

export function chatMessage(input: {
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

export async function mockAuthenticatedChat(
  page: Page,
  getCurrentDetail: () => ReturnType<typeof chatDetail>,
  dictationConfigured = false,
  nativeLanguage?: string,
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
        nativeLanguage,
        dictationProvider: dictationConfigured ? "Cloudflare" : null,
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
