import { env } from "cloudflare:workers";
import { expect, it } from "vitest";
import { POST as play } from "@/app/api/progress/playback/route";
import { createAiChatRepository } from "@/lib/ai-chat/repository";
import { withLearningLanguage } from "@/lib/learning-context";
import { getTodayProgress } from "@/lib/progress/today";
import { getProgress, type ProgressChange } from "@/lib/progress/store";
import { AUTHENTICATED_USER_HEADER, encodeUserContext } from "@/lib/user-context";
import { setupD1 } from "./d1-fixture";

setupD1();
const account = "learner";
const now = new Date("2026-12-01T10:15:00Z");
const read = (change?: ProgressChange) => getProgress(env.DB, account, "UTC", now, change);

it("isolates daily goals, league consent, ordinary awards, chat words and playback for one learner", async () => {
  const db = env.DB;
  await db.batch([
    db.prepare("INSERT INTO users (id,created_at,updated_at) VALUES (?, 'x', 'x')").bind(account),
    db.prepare(`INSERT INTO phrases (id, text, pattern, source_type, owner_id, created_at, updated_at, learning_language)
      VALUES ('de-card','Grüße','','custom',?, 'x','x','de')`).bind(account),
    db.prepare(`INSERT INTO phrase_progress (user_id,phrase_id,status,created_at,updated_at)
      VALUES (?, 'de-card', 'learning_now', 'x', 'x')`).bind(account),
    db.prepare(`INSERT INTO phrase_practice_events (id,user_id,phrase_id,practiced_at,rating)
      VALUES ('event',?, 'de-card',?, 'good')`).bind(account, now.toISOString()),
  ]);
  const playback = async () => {
    const origin = "https://local.test";
    const response = await play(new Request(origin + "/api/progress/playback", {
      method: "POST", headers: {
        origin, "Content-Type": "application/json",
        [AUTHENTICATED_USER_HEADER]: encodeUserContext({ subject: account, email: "", name: "" }),
      },
      body: JSON.stringify({ accountId: account, phraseId: "de-card", timeZone: "UTC" }),
    }));
    expect(response.status).toBe(204);
  };
  await read({ goal: 20 });
  await read({ joined: true, shareName: true });
  await withLearningLanguage("de", async () => {
    expect(await read()).toMatchObject({ personal: { goal: 5 }, league: null });
    await read({ goal: 10 });
    const joined = await read({ joined: true, shareName: false });
    expect(joined.league).toMatchObject({ participants: 1, shareName: false, rows: [{ points: 1 }] });
    const repo = createAiChatRepository(db, { now: () => now.toISOString() });
    const chat = await repo.createChat(account);
    await repo.beginTurn(account, chat.id, { content: "Viele GRÜẞE!", clientMessageId: "one", practiceContext: [] });
    await playback();
    const result = await read({ claim: true });
    expect(result.personal).toMatchObject({ goal: 10, messages: 1, practice: 1, chat: { words: 1 } });
    expect(result.newStars).toMatchObject({ saved: 1, words: 1, listened: 1 });
    expect(await getTodayProgress(db, account, { phraseId: "de-card" }, "UTC", now)).toMatchObject({ today: 1, goal: 10 });
  });
  await playback();
  expect(await db.prepare("SELECT learning_language FROM progress_playback_days").all())
    .toMatchObject({ results: [{ learning_language: "de" }] });
  expect(await read({ claim: true })).toMatchObject({
    personal: { goal: 20, practice: 0, stars: 0, messages: 0, chat: { words: 0 } },
    league: { participants: 1, shareName: true, rows: [{ points: 0 }] },
  });
  await db.prepare("DELETE FROM users WHERE id = ?").bind(account).run();
  expect(await db.prepare("SELECT 1 FROM progress_chat_words").first()).toBeNull();
});
