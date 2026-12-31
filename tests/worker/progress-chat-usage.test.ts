/// <reference types="@cloudflare/vitest-plugin/types" />
import { env } from "cloudflare:workers";
import { applyD1Migrations, type D1Migration } from "cloudflare:test";
import { beforeAll, beforeEach, expect, it, vi } from "vitest";
import { createAiChatRepository } from "@/lib/ai-chat/repository";
import { getProgress } from "@/lib/progress/store";
import { prepareChatUsage } from "@/lib/progress/chat-usage";

const first = "2026-12-30T23:59:30.000Z";
const next = "2026-12-31T00:00:01.000Z";
const alice = "alice";
const demo = "demo:visitor";

beforeAll(async () => {
  await applyD1Migrations(env.DB, (env as Env & { TEST_MIGRATIONS: D1Migration[] }).TEST_MIGRATIONS);
  await env.DB.batch(["don't", "DON’T", "take off", "learn", "later"].map((text, i) => env.DB.prepare(`
    INSERT INTO phrases (id, text, pattern, source_type, created_at, updated_at)
    VALUES (?, ?, 'x', 'preset', 'x', 'x')
  `).bind(String(i), text)));
});

beforeEach(async () => {
  await env.DB.prepare("DELETE FROM users").run();
  await env.DB.batch([alice, demo, "bob"].flatMap(id => [
    env.DB.prepare("INSERT INTO users (id, created_at, updated_at) VALUES (?, 'x', 'x')").bind(id),
    env.DB.prepare(`
      INSERT INTO phrase_progress (user_id, phrase_id, status, created_at, updated_at)
      SELECT ?, id, 'to_learn', 'x', 'x' FROM phrases WHERE id <> '4'
    `).bind(id),
  ]));
});

async function send(content: string, timestamp = first, user = alice, clientMessageId = "typed") {
  const repository = createAiChatRepository(env.DB, { now: () => timestamp });
  const chat = await repository.createChat(user);
  const input = { content, clientMessageId, practiceContext: [] };
  const turn = await repository.beginTurn(user, chat.id, input);
  return { chat, turn, input };
}

async function words(user = alice) {
  const { personal } = await getProgress(env.DB, user, "America/New_York", new Date(next));
  return personal.badges.find(badge => badge.id === "words")?.count;
}

it("credits each saved expression once per UTC day across chats, including simultaneous sends and retries", async () => {
  const [{ chat, input, turn }] = await Promise.all([
    send("I don't take off. DON'T!", first, alice, "spoken:1"),
    send("Don’t take   off.", first, alice, "dictation:1"),
  ]);
  expect(await words()).toBe(2);
  const later = createAiChatRepository(env.DB, { now: () => next });
  await later.failTurn(alice, chat.id, input.clientMessageId, "internal_error", turn.attempt!.id);
  expect((await later.beginTurn(alice, chat.id, input)).state).toBe("retrying");
  expect(await words()).toBe(2);
  await send("I don’t take off.", next);
  expect(await words()).toBe(4);
  expect(await words("bob")).toBe(0);
  const rows = await env.DB.prepare("SELECT * FROM progress_chat_words").all();
  expect(rows.results).toHaveLength(4);
  expect(JSON.stringify(rows.results)).not.toMatch(/don.t|take|spoken|dictation/i);
  await env.DB.prepare("DELETE FROM ai_chats").run();
  await env.DB.prepare("DELETE FROM phrase_progress").run();
  expect(await words()).toBe(4);
  await env.DB.prepare("DELETE FROM users").run();
  expect(await env.DB.prepare("SELECT 1 FROM progress_chat_words").first()).toBeNull();
  expect(await env.DB.prepare("SELECT 1 FROM progress_chat_start").first()).toBeNull();
});

it("rolls old daily keys into a single count once, even with concurrent turns", async () => {
  await send("I don't take off.", first);
  await send("Take off.", next);
  const later = "2027-01-02T09:00:00.000Z";
  await Promise.all([send("Learn!", later), send("Learn!", later)]);
  expect(await words()).toBe(4);
  expect(await env.DB.prepare("SELECT prior_uses FROM progress_chat_start").first("prior_uses")).toBe(3);
  expect((await env.DB.prepare("SELECT day FROM progress_chat_words").all()).results).toEqual([{ day: "2027-01-02" }]);
});

it("cannot attribute a new turn to both the legacy window and the first credit", async () => {
  const repository = createAiChatRepository(env.DB, { now: () => first });
  const chat = await repository.createChat(alice);
  const content = "I don't take off. Learn!";
  const credit = await prepareChatUsage(env.DB, alice, { id: "first", clientMessageId: "typed", content, createdAt: first });
  await env.DB.prepare(`
    INSERT INTO ai_chat_messages (id, chat_id, role, sequence, content, status, client_message_id, created_at, updated_at)
    VALUES ('first', ?1, 'user', 1, ?2, 'complete', 'typed', ?3, ?3)
  `).bind(chat.id, content, first).run();
  const claim = () => getProgress(env.DB, alice, "UTC", new Date(next), { claim: true });
  const during = await claim();
  expect(during.personal.chat.words).toBe(3);
  expect(during.newStars?.words).toBeUndefined();
  await credit!();
  expect(await words()).toBe(3);
  expect((await claim()).newStars?.words).toBe(2);
  expect((await claim()).newStars).toBeUndefined();
});

it("keeps the previous third star plus both concurrent first uses", async () => {
  await env.DB.prepare("INSERT INTO progress_awards (user_id, track, stars) VALUES (?, 'words', 3)").bind(alice).run();
  await Promise.all([send("Learn."), send("Take off!")]);
  expect(await words()).toBe(12);
});

it("imports just the prior 50 free messages once and deduplicates words already used today", async () => {
  const repository = createAiChatRepository(env.DB, { now: () => first });
  const chat = await repository.createChat(alice);
  const contents = ["learn", "take off", ...Array(48).fill("unknown"), "don't"];
  await env.DB.batch(contents.map((content, i) => env.DB.prepare(`
    INSERT INTO ai_chat_messages (id, chat_id, role, sequence, content, status, client_message_id, created_at, updated_at)
    VALUES (?1, ?2, 'user', ?3, ?4, 'complete', ?1, ?5, ?5)
  `).bind("old-" + i, chat.id, i + 1, content, i === 50 ? first : "2026-12-29T11:00:00.000Z")));
  expect(await words()).toBe(2);
  await send("Don't take off!");
  // The repeated expression from yesterday counts again. Today's one does not.
  expect(await words()).toBe(3);
  const { personal } = await getProgress(env.DB, alice, "UTC", new Date(next));
  expect(personal.chat.words).toBe(2);
  await send("I learn.", next);
  expect(await words()).toBe(4);
});

it("adds the very next use to the old third star after the old messages have gone", async () => {
  await env.DB.prepare("INSERT INTO progress_awards (user_id, track, stars) VALUES (?, 'words', 3)").bind(alice).run();
  await send("Take off!");
  expect(await words()).toBe(11);
  await send("Don't learn!");
  await send("Don't learn!", next);
  const claim = () => getProgress(env.DB, alice, "UTC", new Date(next), { claim: true });
  const result = await claim();
  expect(result.personal.badges.find(badge => badge.id === "words")).toMatchObject({ count: 15, stars: 5, next: 20 });
  expect(result.newStars?.words).toBe(1);
  expect((await claim()).newStars).toBeUndefined();
});

it("ignores demos and exercises and never credits a card saved after sending", async () => {
  await send("Take off!", first, demo);
  await send("Take off!", first, alice, "exercise-v1:answer");
  expect(await env.DB.prepare("SELECT 1 FROM progress_chat_start").first()).toBeNull();
  await send("Later.");
  await env.DB.prepare(`
    INSERT INTO phrase_progress (user_id, phrase_id, status, created_at, updated_at)
    VALUES (?, '4', 'learned', 'x', 'x')
  `).bind(alice).run();
  expect(await words()).toBe(0);
  await send("Later.");
  expect(await words()).toBe(1);
});

it("does not roll back a user turn or block the reply if the medal write fails", async () => {
  const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  try {
    await env.DB.prepare(`
      CREATE TRIGGER reject_progress BEFORE INSERT ON progress_chat_words
      BEGIN SELECT RAISE(FAIL, 'test'); END
    `).run();
    const { turn } = await send("I learn.");
    expect(turn.state).toBe("created");
    expect(turn.attempt?.status).toBe("pending");
    expect(warn).toHaveBeenCalledWith("Could not record chat vocabulary progress.");
    expect(await words()).toBe(0);
  } finally {
    await env.DB.prepare("DROP TRIGGER IF EXISTS reject_progress").run();
    warn.mockRestore();
  }
});
