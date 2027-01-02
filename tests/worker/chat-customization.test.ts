import { env } from "cloudflare:workers";
import { beforeEach, expect, it } from "vitest";
import { ensureUser } from "@/lib/auth";
import { createAiChatRepository } from "@/lib/ai-chat/repository";
import { AUTHENTICATED_USER_HEADER, encodeUserContext } from "@/lib/user-context";
import { GET, PATCH } from "../../app/api/settings/chat/route";
import { POST as createChat } from "../../app/api/ai/chats/route";
import { setupD1 } from "./d1-fixture";

const origin = "https://unmumble.test";
const alice = "chat-alice";
const bob = "chat-bob";
const profile = (subject: string) => ({ subject, name: "Alex", email: subject + "@example.test" });

setupD1();
beforeEach(async () => {
  await ensureUser(profile(alice), "uk");
  await ensureUser(profile(bob), "fr");
});

async function request(accountId: string | null, data?: unknown, from = origin) {
  const headers = new Headers({ origin: from, "content-type": "application/json" });
  if (accountId) headers.set(AUTHENTICATED_USER_HEADER, encodeUserContext(profile(accountId)));
  const method = data === undefined ? "GET" : "PATCH";
  const req = new Request(origin + "/api/settings/chat", { method, headers, body: JSON.stringify(data) });
  const result = await (data === undefined ? GET(req) : PATCH(req));
  expect(result.headers.get("cache-control")).toContain("no-store");
  return result;
}

it("merges only the switch, preserves other fields, and reads only this account's settings", async () => {
  const off = { mixEnglish: false };
  const on = { mixEnglish: true };
  expect(await (await request(alice)).json()).toEqual({ accountId: alice, settings: on });
  await env.DB.prepare("UPDATE users SET chat_customization = ? WHERE id = ?")
    .bind('{"future":42}', alice).run();
  const response = await request(alice, { accountId: alice, patch: off });
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({ accountId: alice, settings: off });
  expect(await (await request(alice)).json()).toEqual({ accountId: alice, settings: off });
  expect(await (await request(bob)).json()).toEqual({ accountId: bob, settings: on });
  await request(alice, { accountId: alice, patch: on });
  expect(await (await request(alice)).json()).toEqual({ accountId: alice, settings: on });
  const stored = await env.DB.prepare("SELECT chat_customization FROM users WHERE id = ?")
    .bind(alice).first<string>("chat_customization");
  expect(JSON.parse(stored!)).toEqual({ future: 42, mixEnglish: true });
});

it("rejects foreign, demo, unauthenticated, stale, oversized and invalid changes", async () => {
  const change = { accountId: alice, patch: { mixEnglish: true } };
  for (const body of [undefined, change]) {
    expect((await request(null, body)).status).toBe(401);
    expect((await request("demo:shared", body)).status).toBe(403);
  }
  expect((await request(alice, change, "https://other.test")).status).toBe(403);
  expect((await request(bob, change)).status).toBe(409);
  expect((await request(alice, { patch: "x".repeat(1024) })).status).toBe(413);
  for (const patch of [{}, { mixEnglish: "false" }, { mixEnglish: 10 }, { ...change.patch, englishLevel: "A2" }]) {
    expect((await request(alice, { accountId: alice, patch })).status).toBe(400);
  }
});

it("opens a new chat in the native language, and follows changes without rewriting its history", async () => {
  const response = await createChat(new Request(origin + "/api/ai/chats", {
    method: "POST",
    headers: { origin, "content-type": "application/json", [AUTHENTICATED_USER_HEADER]: encodeUserContext(profile(alice)) },
    body: JSON.stringify({ targets: [] }),
  }));
  expect(response.status).toBe(201);
  const { chat } = await response.json<{ chat: { id: string; explanationLanguage: string; messages: { content: string }[] } }>();
  expect(chat.explanationLanguage).toBe("uk");
  expect(chat.messages[0].content).toContain("У словнику");
  const repository = createAiChatRepository(env.DB);
  await env.DB.prepare("UPDATE users SET native_language = 'fr' WHERE id = ?").bind(alice).run();
  expect((await repository.listChats(alice))[0].explanationLanguage).toBe("fr");
  const restored = await repository.getChat(alice, chat.id);
  expect(restored?.explanationLanguage).toBe("fr");
  expect(restored?.messages[0].content).toBe(chat.messages[0].content);
  expect(restored).not.toHaveProperty("customization");
  expect(await repository.getGenerationSettings(bob, chat.id)).toBeNull();
});
