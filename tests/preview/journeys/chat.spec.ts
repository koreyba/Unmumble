import { expect, type Page } from "@playwright/test";
import { test } from "./fixture";
import { newLearner } from "./learner";
import { loseReply } from "./lost-reply";
import { question, reply } from "./provider";

async function savedCards(page: Page) {
  const response = await page.request.get("/api/phrases");
  expect(response.ok()).toBe(true);
  return (await response.json()).phrases.filter((item: { status: string }) => item.status !== "pick");
}

test("a lost chat response and repeated send keep one attempt, one word and private history", async ({ app, page }) => {
  const headers = { origin: app.origin };
  const created = await page.request.post("/api/ai/chats", { headers, data: {} });
  expect(created.status()).toBe(201);
  const { chat } = await created.json();
  const url = `/api/ai/chats/${chat.id}`;
  await page.goto(`/chat?chat=${chat.id}`);
  const field = page.locator(".ai-chat-composer textarea");
  await field.fill(question);
  const { dropped } = await loseReply(page, app.origin + url + "/messages");
  const [send] = await Promise.all([
    page.waitForEvent("requestfailed", r => new URL(r.url()).pathname === `${url}/messages`),
    field.press("Enter"),
  ]);
  expect(await dropped).toBe(200);
  expect(app.provider.calls).toBe(2);

  const repeated = await page.request.post(`${url}/messages`, { headers, data: send.postDataJSON() });
  expect(repeated.status()).toBe(409);
  await page.reload();
  await expect(page.getByLabel(/^Conversation:/).getByText(reply, { exact: true })).toHaveCount(1);
  const history = await (await page.request.get(url)).json();
  const { clientMessageId } = send.postDataJSON();
  expect(history.chat.messages).toMatchObject([
    { role: "assistant", clientMessageId: `opening:${chat.id}` },
    { role: "user", clientMessageId, content: question, status: "complete" },
    { role: "assistant", clientMessageId, content: reply, status: "complete" },
  ]);
  const attempts = await app.db.prepare("SELECT status FROM ai_chat_assistant_attempts WHERE chat_id=?").bind(chat.id).all();
  expect(attempts.results).toEqual([{ status: "complete" }]);
  expect(await savedCards(page)).toMatchObject([{ text: "resilient", translation: "стойкий" }]);
  const { personal } = await (await page.request.get("/api/progress")).json();
  expect(personal.messages).toBe(1);

  expect((await page.request.post("/api/logout", { headers })).ok()).toBe(true);
  await newLearner(app, page.context(), "bob");
  await page.goto("/chat");
  expect((await page.request.get(url)).status()).toBe(404);
  expect(await (await page.request.get("/api/ai/chats")).json()).toMatchObject({ chats: [] });
  expect(await savedCards(page)).toEqual([]);
  expect(await (await page.request.get("/api/progress")).json()).toMatchObject({ personal: { messages: 0 } });
  await expect(page.getByText(reply, { exact: true })).toHaveCount(0);
  expect(app.provider.calls).toBe(2);
});
