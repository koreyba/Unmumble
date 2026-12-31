/// <reference types="@cloudflare/vitest-plugin/types" />
import { env } from "cloudflare:workers";
import { applyD1Migrations, type D1Migration } from "cloudflare:test";
import { beforeAll, beforeEach, expect, it } from "vitest";
import { GET, POST } from "@/app/api/progress/route";
import type { ProgressResponse } from "@/lib/progress/model";
import { getProgress } from "@/lib/progress/store";
import { AUTHENTICATED_USER_HEADER, encodeUserContext } from "@/lib/user-context";
import { deletePracticeEvent, recordPracticeReviews } from "@/lib/vocabulary/spaced-repetition";

const origin = "https://unmumble.test";
const now = new Date("2026-04-05T10:00:00.000Z");
const demo = "demo:play-test";
const alice = "progress-alice";
const bob = "progress-bob";
const members = [alice, bob, "carla", "dan", "eli", "farah", "gus"];
const cards = Array.from({ length: 8 }, (_, i) => `progress-card-${i}`);

beforeAll(async () => {
  await applyD1Migrations(env.DB, (env as Env & { TEST_MIGRATIONS: D1Migration[] }).TEST_MIGRATIONS);
  await env.DB.batch(cards.map(id => env.DB.prepare(`
    INSERT INTO phrases (id, text, pattern, source_type, created_at, updated_at)
    VALUES (?, 'secret phrase', 'x', 'preset', 'x', 'x')
  `).bind(id)));
});

beforeEach(async () => {
  await env.DB.prepare("DELETE FROM users").run();
  await env.DB.batch([...members, demo].map(id => env.DB.prepare(`
    INSERT INTO users (id, email, display_name, created_at, updated_at) VALUES (?, ?, ?, 'x', 'x')
  `).bind(id, id + "@example.org", id === alice ? "Alice Smith" : id === bob ? "Bob Brown" : id)));
});

function request(subject: string, body?: unknown, suffix = "", source = origin, contentType = "application/json") {
  const headers = new Headers({ origin: source, "content-type": contentType });
  if (subject) headers.set(AUTHENTICATED_USER_HEADER, encodeUserContext({ subject, email: "", name: subject }));
  const url = origin + "/api/progress" + suffix;
  if (body === undefined) return GET(new Request(url, { headers }));
  return POST(new Request(url, { method: "POST", headers, body: JSON.stringify(body) }));
}

async function progress(subject: string, body?: object) {
  const response = await request(subject, body && { accountId: subject, ...body }, "?milestones=2");
  expect(response.status).toBe(200);
  expect(response.headers.get("cache-control")).toBe("private, no-store");
  return response.json<ProgressResponse>();
}

it("rejects unauthenticated, stale-account, cross-origin and invalid updates before writing", async () => {
  const change = { accountId: alice, joined: true };
  expect((await request("")).status).toBe(401);
  expect((await request("", change)).status).toBe(401);
  expect((await request(bob, change)).status).toBe(409);
  expect((await request(alice, { joined: true })).status).toBe(409);
  expect((await request(alice, change, "", "https://other.test")).status).toBe(403);
  expect((await request(alice, change, "", origin, "text/plain")).status).toBe(415);
  expect((await request(alice, { goal: "x".repeat(2048) })).status).toBe(413);
  for (const body of [{}, { joined: 1 }, { goal: 7 }, { goal: "10" }, { claim: false }, { claim: 1 },
    { claim: true, stars: 3 }, { claim: true, goal: 10 }, { claim: true, track: "words" },
    { joined: true, goal: 5 }, { joined: true, alias: "mine" }, { goal: 5, userId: bob },
    { shareName: 1 }, { joined: false, shareName: true }, { joined: true, shareName: "yes" }]) {
    expect((await request(alice, { accountId: alice, ...body })).status).toBe(400);
  }
  for (const query of ["?timeZone=", "?timeZone=Bad/Zone", "?timeZone=UTC&timeZone=UTC"]) {
    expect((await request(alice, undefined, query)).status).toBe(400);
    expect((await request(alice, change, query)).status).toBe(400);
  }
  expect(await env.DB.prepare("SELECT * FROM progress_settings").first()).toBeNull();
  expect(await env.DB.prepare("SELECT * FROM progress_awards").first()).toBeNull();
});

it("keeps the shared demo read-only and outside the league", async () => {
  expect((await request(demo, { accountId: demo, joined: true })).status).toBe(403);
  expect((await request(demo, { accountId: demo, goal: 20 })).status).toBe(403);
  expect((await request(demo, { accountId: demo, claim: true })).status).toBe(403);
  expect(await progress(demo)).toMatchObject({ readOnly: true, league: null });
  expect((await progress(alice, { joined: true })).league?.participants).toBe(1);
});

it("keeps opt-in private by default, preserves goals on exit and discards the alias", async () => {
  expect(await progress(alice)).toMatchObject({ personal: { goal: 5 }, league: null });
  expect(await progress(alice, { goal: 10 })).toMatchObject({ personal: { goal: 10 }, league: null });
  const joined = await progress(alice, { joined: true });
  expect(joined.personal.goal).toBe(10);
  expect(joined.league).toEqual({ participants: 1, shareName: false, rows: [
    { alias: expect.stringMatching(/^[A-HJ-NP-Z2-9]{8}$/), name: "Alice", me: true, points: 0, rank: 1 },
  ] });
  expect((await progress(alice, { joined: true })).league).toEqual(joined.league);
  expect((await progress(alice, { goal: 20 })).league).toEqual(joined.league);
  expect(await progress(bob)).toMatchObject({ personal: { goal: 5 }, league: null });
  expect((await progress(bob, { joined: true })).league?.participants).toBe(2);
  expect(await progress(alice, { joined: false })).toMatchObject({ personal: { goal: 20 }, league: null });
  expect(await progress(alice, { shareName: true })).toMatchObject({ personal: { goal: 20 }, league: null });
  expect(await env.DB.prepare("SELECT league_alias FROM progress_settings WHERE user_id = ?")
    .bind(alice).first()).toEqual({ league_alias: null });
  expect((await progress(bob)).league?.participants).toBe(1);
  await env.DB.prepare("DELETE FROM users WHERE id = ?").bind(bob).run();
  expect((await progress(alice, { joined: true })).league?.participants).toBe(1);
});

function event(userId: string, card: string, time: string) {
  return env.DB.prepare(`
    INSERT INTO phrase_practice_events (id, user_id, phrase_id, practiced_at, rating, error_context)
    VALUES (?, ?, ?, ?, 'again', 'private note')
  `).bind(crypto.randomUUID(), userId, card, time);
}

it("keeps earlier members private and shows only a shared first name on scored rows", async () => {
  await env.DB.prepare("INSERT INTO progress_settings (user_id, league_alias) VALUES (?, 'EXISTING')").bind(alice).run();
  await env.DB.prepare("UPDATE users SET given_name = 'Élodie' WHERE id = ?").bind(alice).run();
  const self = await progress(alice);
  expect(self.league).toMatchObject({ shareName: false, rows: [{ alias: "EXISTING", name: "Élodie" }] });
  const joined = await progress(bob, { joined: true, shareName: true });
  expect(joined.league?.shareName).toBe(true);
  expect(JSON.stringify((await progress(alice)).league)).not.toContain("Bob");
  const today = new Date();
  today.setUTCMilliseconds(0);
  await env.DB.batch([event(alice, cards[0], today.toISOString()), event(bob, cards[0], today.toISOString())]);
  const peer = async () => (await progress(bob)).league?.rows.find(row => !row.me);
  expect(await peer()).toEqual({ alias: "EXISTING", rank: 1, points: 1, me: false });
  expect((await progress(alice)).league?.rows.find(row => !row.me)?.name).toBe("Bob");
  expect((await progress(alice, { shareName: true })).league?.shareName).toBe(true);
  expect(await peer()).toEqual({ alias: "EXISTING", name: "Élodie", rank: 1, points: 1, me: false });
  await env.DB.prepare("UPDATE users SET preferred_name = 'Ellie' WHERE id = ?").bind(alice).run();
  expect((await peer())?.name).toBe("Ellie");
  await progress(alice, { shareName: false });
  expect(await peer()).not.toHaveProperty("name");
  await progress(alice, { joined: true, shareName: true });
  expect(await peer()).not.toHaveProperty("name");
  await progress(alice, { shareName: true });
  await env.DB.prepare("UPDATE users SET preferred_name = '' WHERE id = ?").bind(alice).run();
  expect(await peer()).not.toHaveProperty("name");
  expect((await progress(alice)).league?.rows.find(row => row.me)).not.toHaveProperty("name");
  await progress(alice, { joined: false });
  expect(await peer()).toBeUndefined();
  expect((await progress(alice, { joined: true })).league?.shareName).toBe(false);
});

it("combines the top three and four nearest scores without duplicates, including ties and zeroes", async () => {
  const points = [4, 0, 1, 1, 3, 5, 8];
  await env.DB.batch(members.flatMap((id, i) => [
    env.DB.prepare("INSERT INTO progress_settings (user_id, league_alias) VALUES (?, ?)").bind(id, `ALIAS${i}`),
    ...cards.slice(0, points[i]).map(card => event(id, card, now.toISOString())),
  ]));
  const snapshot = await getProgress(env.DB, alice, "UTC", now);
  expect(snapshot.personal.practice).toBe(4);
  expect(snapshot.league).toEqual({ participants: 7, shareName: false, gap: 1, rows: [
    { alias: "ALIAS6", rank: 1, points: 8, me: false },
    { alias: "ALIAS5", rank: 2, points: 5, me: false },
    { alias: "ALIAS0", name: "Alice", rank: 3, points: 4, me: true },
    { alias: "ALIAS4", rank: 4, points: 3, me: false },
    { alias: "ALIAS2", rank: 5, points: 1, me: false },
    { alias: "ALIAS3", rank: 5, points: 1, me: false },
  ] });
  expect(JSON.stringify(snapshot)).not.toMatch(/progress-alice|progress-bob|secret phrase|private note|progress-card/);
  const last = await getProgress(env.DB, bob, "UTC", now);
  await env.DB.batch([
    event(members[4], cards[3], now.toISOString()),
    event(members[4], cards[4], now.toISOString()),
  ]);
  const tied = await getProgress(env.DB, alice, "UTC", now);
  expect(tied.league?.rows.find(row => row.me)?.rank).toBe(4);
  expect(tied.league?.gap).toBe(1);
  expect(last.league?.rows.at(-1)).toEqual({ alias: "ALIAS1", name: "Bob", rank: 7, points: 0, me: true });
});

it("breaks a four-way tie by alias for the podium and keeps the viewer in a full list", async () => {
  const users = [...members, "hana", "ivy"];
  await env.DB.batch(users.flatMap((id, i) => [
    env.DB.prepare("INSERT OR IGNORE INTO users (id, created_at, updated_at) VALUES (?, 'x', 'x')").bind(id),
    env.DB.prepare("INSERT INTO progress_settings (user_id, league_alias) VALUES (?, ?)").bind(id, `ALIAS${i}`),
    ...(i < 4 ? [event(id, cards[0], now.toISOString())] : []),
  ]));
  const { league } = await getProgress(env.DB, "ivy", "UTC", now);
  expect(league?.rows.map(row => row.alias)).toEqual([0, 1, 2, 4, 5, 6, 7, 8].map(i => `ALIAS${i}`));
  expect(league?.rows.map(row => row.rank)).toEqual([1, 1, 1, 5, 5, 5, 5, 5]);
  expect(league?.rows.at(-1)?.me).toBe(true);
});

it("uses local dates for personal progress but a Monday UTC reset for the shared score", async () => {
  // The first two reviews share a local day. The last three do too.
  await env.DB.batch([
    event(alice, cards[0], "2026-03-29T23:59:59.999Z"),
    event(alice, cards[0], "2026-03-30T00:00:00.000Z"),
    event(alice, cards[0], "2026-04-04T22:30:00.000Z"),
    event(alice, cards[0], "2026-04-05T05:00:00.000Z"),
    event(alice, cards[0], "2026-04-05T08:00:00.000Z"),
    event(alice, cards[1], "2026-04-05T10:00:00.001Z"), // Future.
    event(bob, cards[1], now.toISOString()), // Not opted in.
  ]);
  const local = await getProgress(env.DB, alice, "Europe/Zagreb", now, { joined: true });
  const utc = await getProgress(env.DB, alice, "UTC", now);
  expect(local.personal.week.map(day => day.points)).toEqual([1, 0, 0, 0, 0, 0, 1]);
  expect(utc.personal.week.map(day => day.points)).toEqual([1, 0, 0, 0, 0, 1, 1]);
  expect(local.league).toEqual(utc.league);
  expect(local.league).toMatchObject({ participants: 1, rows: [{ points: 3 }] });
  const monday = await getProgress(env.DB, alice, "America/New_York", new Date("2026-04-06T00:00:00.000Z"));
  expect(monday.league).toMatchObject({ participants: 1, rows: [{ points: 0 }] });
  expect(monday.personal.practice).toBeGreaterThan(0);
});

it("reflects actual review corrections and undo without a second points ledger", async () => {
  const phraseId = cards[0];
  await env.DB.prepare(`
    INSERT INTO phrase_progress (user_id, phrase_id, status, created_at, updated_at)
    VALUES (?, ?, 'learning_now', 'x', 'x')
  `).bind(alice, phraseId).run();
  await recordPracticeReviews(env.DB, alice, [{ phraseId, rating: "good" }], new Date("2026-04-04T10:00:00Z"));
  expect((await getProgress(env.DB, alice, "UTC", now)).personal.ready).toBe(1);
  const rating = await recordPracticeReviews(env.DB, alice, [{ phraseId, rating: "again" }], now);
  const snapshot = () => getProgress(env.DB, alice, "UTC", now);
  const first = await getProgress(env.DB, alice, "UTC", now, { joined: true });
  expect(first.personal.ready).toBe(0);
  expect(first.personal.recall).toBe(0);
  expect(first.league?.rows[0].points).toBe(2);
  await recordPracticeReviews(env.DB, alice, [{ phraseId, rating: "easy" }], now);
  const corrected = await snapshot();
  expect(corrected.personal.recall).toBe(100);
  expect(corrected.league).toEqual(first.league);
  await deletePracticeEvent(env.DB, alice, phraseId, rating.results[0].eventId!, now);
  const undone = await snapshot();
  expect(undone.personal.recall).toBeNull();
  expect(undone.league?.rows[0].points).toBe(1);
});

it("counts full runs of practice days across DST once per local date, including misses", async () => {
  const zone = "Europe/Zagreb";
  // March 22 through April 4 at local midnight. March 29 lasts 23 hours.
  const days = Array.from({ length: 14 }, (_, i) =>
    new Date(Date.UTC(2026, 2, 22 + i, i < 8 ? -1 : -2)).toISOString());
  await env.DB.batch([
    ...days.map(day => event(alice, cards[0], day)),
    event(alice, cards[0], "2026-03-29T21:59:59.999Z"),
    event(alice, cards[1], "2026-03-29T21:59:59.999Z"),
    event(bob, cards[0], now.toISOString()),
  ]);
  const { personal } = await getProgress(env.DB, alice, zone, now);
  expect(personal).toMatchObject({ streak: 14, best: 14, weeks: 2, practice: 15, stars: 1, xp: 40, practicedToday: false });
  expect(personal.week[6].points).toBe(0);
  expect((await getProgress(env.DB, bob, zone, now)).personal.streak).toBe(1);
  const expired = await getProgress(env.DB, alice, zone, new Date("2026-04-05T22:00:00Z"));
  expect(expired.personal).toMatchObject({ streak: 0, best: 14, weeks: 2, xp: 40 });
});

it("unites Review, playback and all sent chat days while keeping the card goal and league separate", async () => {
  const zone = "Europe/Zagreb";
  const message = (sequence: number, at: string, role = "user") => env.DB.prepare(`
    INSERT INTO ai_chat_messages (id, chat_id, role, sequence, content, status, client_message_id, created_at, updated_at)
    VALUES (?1, 'streak', ?2, ?3, 'hello', 'complete', ?1, ?4, ?4)
  `).bind(crypto.randomUUID(), role, sequence, at);
  const played = (day: string) => env.DB.prepare("INSERT INTO progress_playback_days (user_id, day) VALUES (?, ?)")
    .bind(alice, day);
  await env.DB.batch([
    env.DB.prepare("INSERT INTO ai_chats (id, user_id, title, created_at, updated_at) VALUES ('streak', ?, 'x', 'x', 'x')")
      .bind(alice),
    message(1, "2026-03-29T10:00:00.000Z", "assistant"),
    message(2, "2026-03-29T22:00:00.000Z"), // March 30 locally, outside the 50-message challenge.
    played("2026-03-31"),
    event(alice, cards[0], "2026-04-01T10:00:00.000Z"),
    played("2026-04-02"),
    event(alice, cards[1], "2026-04-02T10:00:00.000Z"),
    ...Array.from({ length: 50 }, (_, i) => message(i + 3, "2026-04-02T11:00:00.000Z")),
    played("2026-04-03"),
    event(alice, cards[2], "2026-04-04T10:00:00.000Z"),
    message(53, now.toISOString()),
  ]);
  const result = await getProgress(env.DB, alice, zone, now, { joined: true });
  expect(result.personal).toMatchObject({
    streak: 7, best: 7, weeks: 1, practice: 3, xp: 13, practicedToday: true, messages: 52,
  });
  expect(result.personal.week.map(day => day.points)).toEqual([0, 0, 1, 1, 0, 1, 0]);
  expect(result.league?.rows[0].points).toBe(3);
  expect((await getProgress(env.DB, alice, "UTC", now)).personal.streak).toBe(6);
  expect((await getProgress(env.DB, bob, zone, now)).personal.streak).toBe(0);
  await env.DB.prepare("DELETE FROM ai_chats WHERE user_id = ?").bind(alice).run();
  const after = await getProgress(env.DB, alice, zone, now);
  expect(after.personal).toMatchObject({ streak: 5, best: 5, weeks: 0, practice: 3, xp: 3, practicedToday: false });
});

it("ignores invalid and future timestamps and counts a playback-only day once", async () => {
  const played = (userId: string, day: string) => env.DB.prepare(`
    INSERT INTO progress_playback_days (user_id, day) VALUES (?, ?) ON CONFLICT(user_id, day) DO NOTHING
  `).bind(userId, day);
  await env.DB.batch([
    env.DB.prepare("INSERT INTO ai_chats (id, user_id, title, created_at, updated_at) VALUES ('dates', ?, 'x', 'x', 'x')")
      .bind(alice),
    env.DB.prepare(`
      INSERT INTO ai_chat_messages (id, chat_id, role, sequence, status, client_message_id, created_at, updated_at)
      VALUES ('bad', 'dates', 'user', 1, 'complete', 'bad', 'x', 'x'),
             ('later', 'dates', 'user', 2, 'complete', 'later', '2026-04-05T10:00:00.001Z', 'x')
    `),
    played(alice, "2026-04-06"),
  ]);
  const read = async () => (await getProgress(env.DB, alice, "UTC", now)).personal;
  expect(await read()).toMatchObject({ streak: 0, practicedToday: false });
  await env.DB.batch([played(alice, "2026-04-05"), played(alice, "2026-04-05")]);
  expect(await read()).toMatchObject({ streak: 1, practicedToday: true, practice: 0, xp: 0 });
  await expect(played(demo, "2026-04-05").run()).rejects.toThrow();
  await env.DB.prepare("DELETE FROM users WHERE id = ?").bind(alice).run();
  expect(await env.DB.prepare("SELECT * FROM progress_playback_days").first()).toBeNull();
});

it("counts only Learning Now reviews scheduled inside tomorrow's local DST boundaries", async () => {
  const saturday = new Date("2026-03-28T15:00:00Z");
  const due = [
    "2026-03-28T22:59:59.999Z", // Today.
    "2026-03-28T23:00:00.000Z", // Sunday starts here.
    "2026-03-29T21:59:59.999Z",
    "2026-03-29T22:00:00.000Z", // Monday, after a 23-hour Sunday.
    "2026-03-27T14:00:00.000Z", // Overdue.
    "2026-03-29T10:00:00.000Z", // Learned.
    "2026-03-29T11:00:00.000Z", // To learn.
  ];
  await env.DB.batch(cards.map(card => env.DB.prepare(`
    INSERT INTO phrase_progress (user_id, phrase_id, status, created_at, updated_at)
    VALUES (?, ?, 'learning_now', 'x', 'x')
  `).bind(alice, card)));
  await recordPracticeReviews(env.DB, alice, due.map((_, i) => ({ phraseId: cards[i], rating: "good" })),
    new Date("2026-03-25T10:00:00Z"));
  await env.DB.batch([
    ...due.map((time, i) => env.DB.prepare(`
      UPDATE phrase_practice_state SET next_review_at = ? WHERE user_id = ? AND phrase_id = ?
    `).bind(time, alice, cards[i])),
    env.DB.prepare("UPDATE phrase_progress SET status = 'learnt' WHERE user_id = ? AND phrase_id = ?").bind(alice, cards[5]),
    env.DB.prepare("UPDATE phrase_progress SET status = 'to_learn' WHERE user_id = ? AND phrase_id = ?").bind(alice, cards[6]),
  ]);
  const result = await getProgress(env.DB, alice, "Europe/Zagreb", saturday);
  expect(result.personal).toMatchObject({ tomorrow: 2, ready: 3, waiting: 1 });
  expect((await getProgress(env.DB, bob, "Europe/Zagreb", saturday)).personal.tomorrow).toBe(0);
});

it("starts the streak on introduction, then recomputes it and the weekly bonus on Undo", async () => {
  const phraseId = cards[0];
  await env.DB.prepare(`
    INSERT INTO phrase_progress (user_id, phrase_id, status, created_at, updated_at)
    VALUES (?, ?, 'learning_now', 'x', 'x')
  `).bind(alice, phraseId).run();
  const read = async () => (await getProgress(env.DB, alice, "UTC", now, { claim: true })).personal;
  expect(await read()).toMatchObject({ streak: 0, best: 0, weeks: 0, practicedToday: false });
  const events: string[] = [];
  for (let i = 0; i < 7; i++) {
    const date = new Date(Date.UTC(2026, 2, 30 + i, 10));
    const result = await recordPracticeReviews(env.DB, alice, [{ phraseId, rating: i ? "again" : "good" }], date);
    events.push(result.results[0].eventId!);
    if (!i) expect((await getProgress(env.DB, alice, "UTC", date)).personal.streak).toBe(1);
  }
  const full = await read();
  expect(full).toMatchObject({ streak: 7, best: 7, weeks: 1, practice: 7, practicedToday: true });
  await deletePracticeEvent(env.DB, alice, phraseId, events[6], now);
  const undone = await read();
  expect(undone).toMatchObject({ streak: 6, best: 6, weeks: 0, practice: 6, xp: full.xp - 11, practicedToday: false });
  await deletePracticeEvent(env.DB, alice, phraseId, events[1], now);
  expect(await read()).toMatchObject({ streak: 4, best: 4, weeks: 0 });
});

it("counts only this user's current Practice, sent chat messages and real playback", async () => {
  const save = (userId: string, index: number, status: string) => env.DB.prepare(`
    INSERT INTO phrase_progress (user_id, phrase_id, status, created_at, updated_at) VALUES (?, ?, ?, 'x', 'x')
  `).bind(userId, cards[index], status);
  const chat = (userId: string) => env.DB.prepare(`
    INSERT INTO ai_chats (id, user_id, title, created_at, updated_at) VALUES (?1, ?1, 'private', 'x', 'x')
  `).bind(userId);
  const message = (userId: string, sequence: number, role: string) => env.DB.prepare(`
    INSERT INTO ai_chat_messages (id, chat_id, role, sequence, content, status, client_message_id, created_at, updated_at)
    VALUES (?1, ?2, ?3, ?4, 'private', 'complete', ?1, 'x', 'x')
  `).bind(crypto.randomUUID(), userId, role, sequence);
  const listen = (userId: string) => env.DB.prepare(`
    INSERT INTO progress_listens (user_id, phrase_id) VALUES (?, ?)
  `).bind(userId, cards[1]);
  const video = (userId: string, played: boolean) => env.DB.prepare(`
    INSERT INTO saved_videos (id, user_id, youtube_video_id, first_played_at, created_at, updated_at)
    VALUES (?1, ?2, ?1, ?3, 'x', 'x')
  `).bind(crypto.randomUUID(), userId, played ? now.toISOString() : null);

  await env.DB.batch([
    ...["pick", "to_learn", "learning_now", "learnt", "learned"].map((status, i) => save(alice, i, status)),
    save(bob, 0, "learnt"),
    chat(alice), chat(bob), message(alice, 1, "assistant"), message(alice, 2, "user"), message(bob, 1, "user"),
    listen(alice), listen(bob), video(alice, false), video(alice, true), video(bob, true),
  ]);
  const result = await progress(alice, { joined: true });
  const counts = Object.fromEntries(result.personal.badges.map(badge => [badge.id, badge.count]));
  expect(counts).toEqual({ saved: 4, learned: 2, words: 0, listened: 1, videos: 1, reviews: 0 });
  expect(result.personal).toMatchObject({ ready: 1, waiting: 1, streak: 0, best: 0, weeks: 0, practicedToday: false });
  expect(result.personal.messages).toBe(1);
  expect(result.league?.rows[0].points).toBe(0);
  await env.DB.prepare("DELETE FROM ai_chats WHERE user_id = ?").bind(alice).run();
  expect((await progress(alice)).personal.messages).toBe(0);
});

it("matches saved words and phrases in the latest 50 personal chat turns, skipping exercises before the cutoff", async () => {
  const vocabulary = ["older", "alpha", "beta", "gamma", "figure out", "take off", "exercise", "assistant", "foreign", "removed", "other"];
  await env.DB.batch(vocabulary.flatMap(word => {
    const owner = word === "foreign" ? bob : alice;
    return [
      env.DB.prepare(`
        INSERT INTO phrases (id, text, pattern, source_type, owner_id, created_at, updated_at)
        VALUES (?1, ?1, 'x', 'custom', ?2, 'x', 'x')
      `).bind(word, owner),
      env.DB.prepare(`
        INSERT INTO phrase_progress (user_id, phrase_id, status, created_at, updated_at)
        VALUES (?, ?, ?, 'x', 'x')
      `).bind(owner, word, word === "removed" ? "pick" : "to_learn"),
    ];
  }));
  expect((await progress(alice)).personal.chat).toEqual({ words: 0, withVoice: 0 });

  const chat = (owner: string) => env.DB.prepare(`
    INSERT INTO ai_chats (id, user_id, title, created_at, updated_at) VALUES (?1, ?1, 'private', 'x', 'x')
  `).bind(owner);
  const message = (owner: string, n: number, content: string, prefix = "", role = "user") => env.DB.prepare(`
    INSERT INTO ai_chat_messages (id, chat_id, role, sequence, content, status, client_message_id, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, 'complete', ?, 'x', 'x')
  `).bind(crypto.randomUUID(), owner, role, n, content, prefix + n);
  await env.DB.batch([
    chat(alice), chat(bob),
    message(alice, 1, "older"), // 51st most recent user turn.
    message(alice, 2, "ALPHA!", "spoken:"),
    ...Array.from({ length: 47 }, (_, i) => message(alice, i + 3, "hello")),
    message(alice, 50, "Beta alpha figure OUT, take", "dictation:"),
    message(alice, 51, "off gamma gamma foreign removed"),
    message(alice, 52, "exercise", "exercise-v1:example:"),
    message(alice, 53, "assistant", "", "assistant"),
    message(bob, 54, "other"),
  ]);
  const result = await progress(alice);
  expect(result.personal.chat).toEqual({ words: 4, withVoice: 3 });
  expect(JSON.stringify(result)).not.toMatch(/alpha|beta|gamma|figure out|spoken:|dictation:|example:/i);
  const claimed = await progress(alice, { claim: true });
  expect(claimed.personal.badges.find(badge => badge.id === "words")).toMatchObject({ count: 4, stars: 2 });
  expect(claimed.newStars).toEqual({ saved: 1, words: 2 });
  await env.DB.prepare("DELETE FROM ai_chats WHERE user_id = ?").bind(alice).run();
  const after = await progress(alice);
  expect(after.personal.chat).toEqual({ words: 0, withVoice: 0 });
  expect(after.personal.messages).toBe(0);
  expect(after.personal.badges.find(badge => badge.id === "words")).toEqual({
    id: "words", count: 3, stars: 2, next: 5,
  });
  expect(after.personal.xp).toBe(claimed.personal.xp);
});

it("keeps three visible slots for older mobile bundles without capping earned XP", async () => {
  await env.DB.prepare("INSERT INTO progress_awards (user_id, track, stars, level) VALUES (?, 'videos', 3, 7)").bind(alice).run();
  const current = await progress(alice);
  const old = await (await request(alice)).json<ProgressResponse>();
  expect(current.personal.badges.find(b => b.id === "videos")).toMatchObject({ stars: 7, next: 60 });
  expect(old.personal.badges.find(b => b.id === "videos")).toMatchObject({ stars: 3, next: null });
  expect(old.personal.xp).toBe(current.personal.xp);
});

it("only an explicit server-calculated claim preserves stars through card deletion", async () => {
  const awards = async () => (await env.DB.prepare("SELECT track, stars FROM progress_awards ORDER BY track").all()).results;
  await env.DB.prepare(`
    INSERT INTO phrase_progress (user_id, phrase_id, status, created_at, updated_at)
    VALUES (?, ?, 'learnt', 'x', 'x')
  `).bind(alice, cards[0]).run();
  const preview = await progress(alice);
  expect(preview.personal.stars).toBe(2);
  expect(preview).not.toHaveProperty("newStars");
  expect(await progress(alice, { goal: 20 })).not.toHaveProperty("newStars");
  expect(await progress(alice, { joined: true })).not.toHaveProperty("newStars");
  expect(await awards()).toEqual([]);

  const claim = () => progress(alice, { claim: true });
  const snapshots = await Promise.all([claim(), claim(), claim()]);
  expect(snapshots.flatMap(result => result.newStars ?? [])).toEqual([{ saved: 1, learned: 1 }]);
  for (const result of snapshots) {
    expect(result.personal).toMatchObject({ stars: 2, goal: 20, practice: 0 });
    expect(result.league?.rows[0].points).toBe(0);
  }
  expect(await awards()).toEqual([{ track: "learned", stars: 1 }, { track: "saved", stars: 1 }]);
  await env.DB.prepare("DELETE FROM phrase_progress WHERE user_id = ?").bind(alice).run();
  const after = await claim();
  expect(after).not.toHaveProperty("newStars");
  expect(after.personal.stars).toBe(2);
  expect(after.personal.badges.every(badge => badge.count === 0)).toBe(true);
  expect((await progress(bob)).personal.stars).toBe(0);
  await env.DB.prepare("DELETE FROM users WHERE id = ?").bind(alice).run();
  expect(await awards()).toEqual([]);
});

// Interleave a second write after the first tab's read, before its claim.
function delayedClaim(interleave: () => Promise<void>) {
  let first = true;
  const db = {
    prepare: env.DB.prepare.bind(env.DB),
    async batch<T>(statements: D1PreparedStatement[]) {
      const result = await env.DB.batch<T>(statements);
      if (first) {
        first = false;
        await interleave();
      }
      return result;
    },
  } as D1Database;
  return getProgress(db, alice, "UTC", now, { claim: true });
}

function playedVideo(id: string) {
  return env.DB.prepare(`
    INSERT INTO saved_videos (id, user_id, youtube_video_id, first_played_at, created_at, updated_at)
    VALUES (?1, ?2, ?1, 'x', 'x', 'x')
  `).bind(id, alice);
}

it("grants every new video milestone once across tabs and keeps its XP after deletion", async () => {
  const claim = () => getProgress(env.DB, alice, "UTC", now, { claim: true });
  const stored = () => env.DB.prepare("SELECT stars, level FROM progress_awards WHERE user_id = ? AND track = 'videos'")
    .bind(alice).first();
  const videos = Array.from({ length: 30 }, (_, index) => playedVideo(String(index)));
  await env.DB.batch(videos.slice(0, 10));
  expect((await claim()).newStars).toEqual({ videos: 3 });
  expect(await stored()).toEqual({ stars: 2, level: 3 });
  await env.DB.batch(videos.slice(10));
  const snapshots = await Promise.all([claim(), claim(), claim()]);
  expect(snapshots.flatMap(result => result.newStars ?? [])).toEqual([{ videos: 2 }]);
  for (const { personal } of snapshots) {
    expect(personal).toMatchObject({ stars: 5, xp: 25 });
    expect(personal.badges.find(badge => badge.id === "videos")).toMatchObject({ count: 30, stars: 5, next: 40 });
  }
  expect(await claim()).not.toHaveProperty("newStars");
  expect(await stored()).toEqual({ stars: 3, level: 5 });
  await env.DB.prepare("DELETE FROM saved_videos WHERE user_id = ?").bind(alice).run();
  const after = await claim();
  expect(after).not.toHaveProperty("newStars");
  expect(after.personal).toMatchObject({ stars: 5, xp: 25 });
  expect(after.personal.badges.find(badge => badge.id === "videos")).toMatchObject({ count: 0, stars: 5, next: 40 });
});

it("preserves the former final milestone when an older worker upgrades a claim mid-flight", async () => {
  await env.DB.batch(Array.from({ length: 10 }, (_, index) => playedVideo(String(index))));
  const delayed = await delayedClaim(async () => {
    await env.DB.prepare("INSERT INTO progress_awards (user_id, track, stars) VALUES (?, 'videos', 3)").bind(alice).run();
    await env.DB.prepare("DELETE FROM saved_videos WHERE user_id = ?").bind(alice).run();
  });
  expect(delayed).not.toHaveProperty("newStars");
  const after = await getProgress(env.DB, alice, "UTC", now, { claim: true });
  expect(after.personal).toMatchObject({ stars: 4, xp: 20 });
  expect(after.personal.badges.find(badge => badge.id === "videos")).toMatchObject({ count: 0, stars: 4, next: 30 });
  expect(after).not.toHaveProperty("newStars");
  await env.DB.batch(Array.from({ length: 30 }, (_, index) => playedVideo(String(index))));
  const upgraded = await getProgress(env.DB, alice, "UTC", now, { claim: true });
  expect(upgraded).toMatchObject({ newStars: { videos: 1 }, personal: { stars: 5, xp: 25 } });
});

it("reports only the remaining level if another tab claims the first one between read and write", async () => {
  await env.DB.batch(["1", "2", "3", "4", "5"].map(playedVideo));
  const delayed = await delayedClaim(async () => {
    await env.DB.prepare("DELETE FROM saved_videos WHERE user_id = ? AND id <> '1'").bind(alice).run();
    expect((await progress(alice, { claim: true })).newStars).toEqual({ videos: 1 });
  });
  expect(delayed.newStars).toEqual({ videos: 1 });
  expect((await progress(alice, { claim: true })).newStars).toBeUndefined();
});

it("a late claim cannot overwrite a higher award earned in another tab", async () => {
  await playedVideo("first").run();
  const delayed = await delayedClaim(async () => {
    await env.DB.batch(["2", "3", "4", "5"].map(playedVideo));
    expect((await progress(alice, { claim: true })).newStars).toEqual({ videos: 2 });
    await env.DB.prepare("DELETE FROM saved_videos WHERE user_id = ?").bind(alice).run();
  });
  expect(delayed).not.toHaveProperty("newStars");
  const result = await progress(alice);
  expect(result.personal.badges.find(badge => badge.id === "videos")).toEqual({
    id: "videos", stars: 2, count: 0, next: 10,
  });
});

it("a claim started before account deletion cannot grant awards to a recreated account", async () => {
  await env.DB.prepare("INSERT INTO progress_listens (user_id, phrase_id) VALUES (?, ?)").bind(alice, cards[0]).run();
  const delayed = await delayedClaim(async () => {
    await env.DB.prepare("DELETE FROM users WHERE id = ?").bind(alice).run();
    await env.DB.prepare("INSERT INTO users (id, created_at, updated_at) VALUES (?, 'new', 'new')").bind(alice).run();
  });
  expect(delayed).not.toHaveProperty("newStars");
  expect((await progress(alice)).personal.stars).toBe(0);
  expect(await env.DB.prepare("SELECT * FROM progress_awards").first()).toBeNull();
});
