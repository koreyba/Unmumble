/// <reference types="@cloudflare/vitest-plugin/types" />
import { applyD1Migrations, type D1Migration } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { expect, it } from "vitest";
import { POST as play } from "@/app/api/progress/playback/route";
import { createAiChatRepository } from "@/lib/ai-chat/repository";
import { withLearningLanguage } from "@/lib/learning-context";
import { getProgress, type ProgressChange } from "@/lib/progress/store";
import { AUTHENTICATED_USER_HEADER, encodeUserContext } from "@/lib/user-context";
import { savePracticeCards } from "@/lib/vocabulary/practice-cards";
import { db, list, owner, save } from "./videos-fixture";

const now = new Date("2026-12-01T10:15:00Z");
const progress = (change?: ProgressChange) => getProgress(db, owner, "UTC", now, change);

async function practice(translation: string, goal: number, shareName: boolean) {
  const [{ phraseId }] = await savePracticeCards(db, owner, [{ text: "Gift", translation }]);
  await progress({ goal });
  const result = await progress({ joined: true, shareName });
  expect(result.personal.goal).toBe(goal);
  expect(result.league).toMatchObject({ shareName, participants: 1 });
  const repo = createAiChatRepository(db, { now: () => now.toISOString() });
  const chat = await repo.createChat(owner);
  await repo.beginTurn(owner, chat.id, { content: "Gift", clientMessageId: "one", practiceContext: [] });
  const origin = "https://local.test";
  const response = await play(new Request(origin + "/api/progress/playback", {
    method: "POST", headers: {
      origin, "Content-Type": "application/json",
      [AUTHENTICATED_USER_HEADER]: encodeUserContext({ subject: owner, email: "", name: "" }),
    },
    body: JSON.stringify({ accountId: owner, phraseId, timeZone: "UTC" }),
  }));
  expect(response.status).toBe(204);
  const claims = await progress({ claim: true });
  expect(claims.newStars).toMatchObject({ saved: 1, words: 1, listened: 1 });
  const video = await save({ originPhraseId: phraseId, progress: { seconds: 11 } });
  const update = await save({ progress: { seconds: 12 } }, owner, 200);
  expect(update.id).toBe(video.id);
  return update;
}

it("keeps English writable on both sides of the course-key migration", async () => {
  const { TEST_MIGRATIONS: migrations } = env as Env & { TEST_MIGRATIONS: D1Migration[] };
  await applyD1Migrations(db, migrations.filter(({ name }) => name < "0052_"));
  await db.prepare("INSERT INTO users (id, created_at, updated_at) VALUES (?, 'x', 'x')").bind(owner).run();
  const en = await practice("present", 10, true);
  expect(en.language).toBe("english");
  expect((await progress({ goal: 20 })).personal.goal).toBe(20);

  await applyD1Migrations(db, migrations.filter(({ name }) => name < "0053_"));
  const de = await withLearningLanguage("de", () => practice("poison", 5, true));
  expect(de.id).not.toBe(en.id);
  expect(de.originPhraseId).not.toBe(en.originPhraseId);

  // The rollback Worker uses this same default English path with German rows present.
  expect((await list()).videos).toEqual([en]);
  expect(await progress({ goal: 10 })).toMatchObject({ personal: { goal: 10, messages: 1, chat: { words: 1 } } });
  expect((await progress({ shareName: false })).league?.shareName).toBe(false);
  expect((await save({ progress: { seconds: 27 } }, owner, 200)).id).toBe(en.id);
  await withLearningLanguage("de", async () => {
    expect((await list()).videos).toEqual([de]);
    expect(await progress({ claim: true })).toMatchObject({
      personal: { goal: 5, messages: 1, chat: { words: 1 } }, league: { shareName: true },
    });
  });
  expect((await db.prepare("PRAGMA foreign_key_check").all()).results).toEqual([]);
}, 45_000);
