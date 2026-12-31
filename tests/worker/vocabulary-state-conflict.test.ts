/// <reference types="@cloudflare/vitest-plugin/types" />
import { applyD1Migrations, type D1Migration } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { beforeAll, beforeEach, expect, it } from "vitest";
import { vocabularyTools } from "@/lib/agent-tools/vocabulary";
import { createAiChatTools } from "@/lib/ai-chat/tools";
import { handleMcp } from "@/lib/mcp/server";
import { custom, db, preset, seedCards, snapshot, user } from "./vocabulary-state-fixture";

const [a, b] = custom;
const [p, q] = preset;
const ten = [...preset, ...custom];
const conflict = "Vocabulary changed. Refresh before retrying.";
type Command = "move_phrases" | "delete_phrases";

beforeAll(async () => {
  await applyD1Migrations(db, (env as Env & { TEST_MIGRATIONS: D1Migration[] }).TEST_MIGRATIONS);
});
beforeEach(seedCards);

function args(name: Command, phraseIds: string[]) {
  return name === "move_phrases" ? { phraseIds, category: "learned" } : { phraseIds };
}

function invoke(name: Command, ids: string[], database = db) {
  const tool = vocabularyTools({ user, db: database }).find(tool => tool.name === name)!;
  return tool.run(tool.inputSchema.parse(args(name, ids)));
}

// Commit a rival change between the tool's read and its batch. Execute the real batch unmodified.
async function race(call: (database: D1Database) => unknown, rival: D1PreparedStatement) {
  let expected: Awaited<ReturnType<typeof snapshot>> | undefined;
  const database = {
    prepare: (sql: string) => db.prepare(sql),
    batch: async (statements: D1PreparedStatement[]) => {
      if (!expected) {
        expect((await rival.run()).meta.changes).toBeGreaterThan(0);
        expected = await snapshot();
      }
      return db.batch(statements);
    },
  } as D1Database;
  const outcome = await call(database);
  expect(expected).toBeDefined();
  expect(await snapshot()).toEqual(expected);
  return outcome;
}

const move = (id: string) => db.prepare(`
  UPDATE phrase_progress SET status = 'to_learn' WHERE user_id = ? AND phrase_id = ?
`).bind(user.subject, id);

for (const name of ["move_phrases", "delete_phrases"] as const) {
  it.each([
    { ids: [a, b], stale: b },
    { ids: [b, a], stale: b },
    { ids: [p, b], stale: b },
    { ids: [b, p], stale: b },
    { ids: [a, p], stale: p },
    { ids: [p, q], stale: q },
    { ids: [b], stale: b },
    { ids: ten, stale: b },
  ])(`${name} preserves all rows when $stale changes in $ids`, async ({ ids, stale }) => {
    const response = await race(database => invoke(name, ids, database), move(stale));
    expect(response).toEqual({ ok: false, message: conflict });
  });

  it.each([
    ["renamed", "UPDATE phrases SET text = 'changed' WHERE id = ?"],
    ["missing", "DELETE FROM phrases WHERE id = ?"],
  ])(`${name} preserves the rival's %s card and all other data`, async (_, sql) => {
    const response = await race(database => invoke(name, [a, p, b], database), db.prepare(sql).bind(b));
    expect(response).toEqual({ ok: false, message: conflict });
  });

  it(`${name} handles ten cards and leaves another learner's progress intact`, async () => {
    const state = name === "move_phrases" ? "learned" : "removed";
    const entries = ten.map(phraseId => ({ phraseId, text: `word ${phraseId}`, state }));
    const before = await snapshot();
    expect(await invoke(name, ten)).toEqual({ ok: true, data: { entries } });
    const after = await snapshot();
    const progress = after.phrase_progress.filter(row => row.user_id === user.subject);
    const others = (row: Record<string, unknown>) => row.user_id !== user.subject;
    expect(after.phrase_progress.filter(others)).toEqual(before.phrase_progress.filter(others));
    if (name === "move_phrases") {
      expect(progress.map(row => row.status)).toEqual(ten.map(() => "learnt"));
      expect(await invoke(name, ten)).toEqual({ ok: true, data: { entries } });
      expect(await snapshot()).toEqual(after);
    } else {
      expect(after.phrases.map(row => row.id)).toEqual(preset);
      expect(progress.map(row => row.status)).toEqual(preset.map(() => "pick"));
      for (const table of ["phrase_meanings", "phrase_examples", "phrase_practice_events", "phrase_practice_state"]) {
        expect(before[table], table).toHaveLength(1);
        expect(after[table], table).toHaveLength(0);
      }
      expect(after.saved_videos[0].origin_phrase_id).toBeNull();
      expect(after.ai_chat_practice_items[0]).toMatchObject({ phrase_id: null, selected_meaning_id: null });
      expect(await invoke(name, ten)).toEqual({ ok: false, message: "Phrase not found. Refresh your vocabulary." });
      expect(await snapshot()).toEqual(after);
    }
  });

  it(`${name} validates the limit before deduplication and applies repeated IDs once`, async () => {
    const tool = vocabularyTools({ db, user }).find(tool => tool.name === name)!;
    expect(tool.inputSchema.safeParse(args(name, [...ten, a])).success).toBe(false);
    expect(await invoke(name, [a, a])).toEqual({ ok: true, data: { entries: [
      { phraseId: a, text: `word ${a}`, state: name === "move_phrases" ? "learned" : "removed" },
    ] } });
  });
}

it("MCP returns its ordinary conflict without losing the other card", async () => {
  const response = await race(async database => {
    const request = new Request("https://unmumble.online/mcp", {
      method: "POST",
      headers: { "content-type": "application/json", accept: "application/json, text/event-stream" },
      body: JSON.stringify({ jsonrpc: "2.0", method: "tools/call", id: 1,
        params: { name: "delete_phrases", arguments: { phraseIds: [a, b] } } }),
    });
    return (await handleMcp(request, database, user)).json();
  }, move(b));
  expect(response).toMatchObject({ result: { isError: true, content: [{ type: "text", text: conflict }] } });
});

it("chat gets a recoverable tool rejection without moving the other card", async () => {
  const response = await race(database => {
    const tools = createAiChatTools(vocabularyTools({ db: database, user }), {
      execute: async ({ run }) => run(),
    });
    return tools.move_phrases.execute!(args("move_phrases", [a, b]), { toolCallId: "move", messages: [], context: {} });
  }, move(b));
  expect(response).toEqual({ ok: false, error: "tool_rejected", message: conflict });
});

// A trigger changes the result without raising an error. Only the product may abort the batch.
it.each([
  ["move_phrases", `
    AFTER UPDATE OF status ON phrase_progress WHEN NEW.phrase_id = 'state-b' AND NEW.status = 'learnt'
    BEGIN UPDATE phrase_progress SET status = 'learning_now' WHERE rowid = NEW.rowid; END
  `],
  ["delete_phrases", `
    BEFORE DELETE ON phrases WHEN OLD.id = 'state-b' BEGIN SELECT RAISE(IGNORE); END
  `],
] as const)("%s rolls the transaction back if its final state is incomplete", async (name, trigger) => {
  const before = await snapshot();
  await db.prepare(`CREATE TRIGGER incomplete_state ${trigger}`).run();
  try {
    const response = await invoke(name, [a, p, b]);
    expect(await snapshot()).toEqual(before);
    expect(response).toEqual({ ok: false, message: conflict });
  } finally {
    await db.prepare("DROP TRIGGER incomplete_state").run();
  }
});

it("propagates unrelated database failures", async () => {
  const before = await snapshot();
  await db.prepare(`
    CREATE TRIGGER unavailable BEFORE DELETE ON phrases BEGIN SELECT RAISE(ABORT, 'unavailable'); END
  `).run();
  try {
    await expect(invoke("delete_phrases", [p, a])).rejects.toThrow("unavailable");
    expect(await snapshot()).toEqual(before);
  } finally {
    await db.prepare("DROP TRIGGER unavailable").run();
  }
});

it("removing a single catalog entry keeps the shared card and the other learner's queue", async () => {
  expect(await invoke("delete_phrases", [p])).toEqual({ ok: true, data: { entries: [
    { phraseId: p, text: `word ${p}`, state: "removed" },
  ] } });
  const after = await snapshot();
  expect(after.phrases.some(row => row.id === p)).toBe(true);
  expect(after.phrase_progress.filter(row => row.phrase_id === p)).toMatchObject([
    { user_id: user.subject, status: "pick" },
    { user_id: "state-other", status: "to_learn" },
  ]);
});
