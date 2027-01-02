import assert from "node:assert/strict";
import test from "node:test";
import { z } from "zod";
import { AI_CHAT_MAX_TOOL_CALLS_PER_TURN, createAiChatTools } from "../lib/ai-chat/tools.ts";
import { buildVocabularyOpeningMessage } from "../lib/ai-chat/vocabulary-opening.ts";
import ru from "../locales/ru.json" with { type: "json" };

const executor = { execute: (input) => input.run() };
const write = { readOnlyHint: false, destructiveHint: true };

function sharedTool(overrides = {}) {
  return {
    name: "list_phrases",
    description: "List saved cards.",
    annotations: { readOnlyHint: true },
    inputSchema: z.strictObject({ limit: z.number().optional() }),
    run: () => ({ ok: true, data: { items: [] } }),
    ...overrides,
  };
}

function options(toolCallId, abortSignal = new AbortController().signal) {
  return { toolCallId, messages: [], abortSignal };
}

test("the chat offers every shared tool with its own name, description and input", () => {
  const shared = [sharedTool(), sharedTool({ name: "delete_phrases", annotations: write, description: "Delete." })];
  const tools = createAiChatTools(shared, executor);
  assert.deepEqual(Object.keys(tools), ["list_phrases", "delete_phrases"]);
  assert.equal(tools.delete_phrases.description, "Delete.");
  assert.equal(tools.delete_phrases.inputSchema, shared[1].inputSchema);
});

test("a tool returns its data once and passes a refusal to the model", async () => {
  const tools = createAiChatTools([
    sharedTool({ run: () => ({ ok: true, data: { items: ["run"] }, text: "Shown to MCP clients" }) }),
    sharedTool({ name: "get_phrase", run: () => ({ ok: false, message: "Phrase not found." }) }),
  ], executor);
  assert.deepEqual(await tools.list_phrases.execute({}, options("read")), { ok: true, items: ["run"] });
  assert.deepEqual(await tools.get_phrase.execute({}, options("missing")), {
    ok: false, error: "tool_rejected", message: "Phrase not found.",
  });
});

test("calls over the limit do not run and tell the model to answer", async () => {
  let runs = 0;
  const run = () => {
    runs += 1;
    return { ok: true, data: {} };
  };
  const tools = createAiChatTools([sharedTool({ run }), sharedTool({ name: "delete_phrases", annotations: write, run })], executor);
  const results = await Promise.all(Array.from({ length: AI_CHAT_MAX_TOOL_CALLS_PER_TURN + 1 }, (_, index) =>
    tools[index % 2 ? "delete_phrases" : "list_phrases"].execute({}, options(`call-${index}`))));
  assert.deepEqual(results.map(({ ok }) => ok), [...Array(AI_CHAT_MAX_TOOL_CALLS_PER_TURN).fill(true), false]);
  assert.equal(results.at(-1).error, "tool_rejected");
  assert.equal(runs, AI_CHAT_MAX_TOOL_CALLS_PER_TURN);
});

test("a queued call does not start after its time limit", async () => {
  let finishFirst;
  let deleted = false;
  const tools = createAiChatTools([
    sharedTool({ run: () => new Promise((resolve) => { finishFirst = () => resolve({ ok: true, data: {} }); }) }),
    sharedTool({ name: "delete_phrases", annotations: write, run: () => {
      deleted = true;
      return { ok: true, data: {} };
    } }),
  ], executor);
  const limit = new AbortController();
  const first = tools.list_phrases.execute({}, options("first"));
  const second = tools.delete_phrases.execute({}, options("second", limit.signal));
  limit.abort(new Error("time limit"));
  await assert.rejects(second, /time limit/u);
  finishFirst();
  await first;
  await new Promise((resolve) => { setImmediate(resolve); });
  assert.equal(deleted, false);
});

test("calls of one step run one after another", async () => {
  const events = [];
  const slow = (name, ms) => sharedTool({
    name,
    annotations: write,
    async run() {
      events.push(`${name} starts`);
      await new Promise((resolve) => { setTimeout(resolve, ms); });
      events.push(`${name} ends`);
      return { ok: true, data: {} };
    },
  });
  const tools = createAiChatTools([slow("first", 10), slow("second", 0)], executor);
  await Promise.all([tools.first.execute({}, options("1")), tools.second.execute({}, options("2"))]);
  assert.deepEqual(events, ["first starts", "first ends", "second starts", "second ends"]);
});

test("the browser's time zone replaces the model's guess", async () => {
  const inputs = [];
  const run = (input) => {
    inputs.push(input);
    return { ok: true, data: {} };
  };
  const tools = createAiChatTools([
    sharedTool({ run }),
    sharedTool({ name: "get_review_candidates", inputSchema: z.strictObject({ timeZone: z.string().optional() }), run }),
  ], executor, "Europe/Zagreb");
  await tools.get_review_candidates.execute({}, options("empty"));
  await tools.get_review_candidates.execute({ timeZone: "Europe/Moscow" }, options("guess"));
  await tools.list_phrases.execute({}, options("no-zone"));
  assert.deepEqual(inputs, [{ timeZone: "Europe/Zagreb" }, { timeZone: "Europe/Zagreb" }, {}]);
});

test("an oversized page is read again with a smaller limit", async () => {
  const limits = [];
  const tools = createAiChatTools([
    sharedTool({
      run({ limit = 20 }) {
        limits.push(limit);
        return { ok: true, data: { items: Array(limit).fill("x".repeat(1_500)), nextCursor: limit } };
      },
    }),
    sharedTool({ name: "get_phrase", inputSchema: z.strictObject({}), run: () => ({ ok: true, data: { text: "x".repeat(9_000) } }) }),
  ], executor);
  const page = await tools.list_phrases.execute({}, options("large-page"));
  assert.deepEqual(limits, [20, 10, 5]);
  assert.equal(page.items.length, 5);
  assert.equal(page.nextCursor, 5);
  assert.equal((await tools.get_phrase.execute({}, options("large-card"))).error, "tool_rejected");
});

test("an oversized write runs once and still reports the rows that failed", async () => {
  let runs = 0;
  const failed = { index: 7, status: "error", error: "Could not save this phrase." };
  const tools = createAiChatTools([sharedTool({
    name: "add_phrases",
    annotations: write,
    run() {
      runs += 1;
      const rows = Array.from({ length: 100 }, (_, index) => ({ index, status: "added", phraseId: `phrase-${"x".repeat(80)}` }));
      rows[7] = failed;
      return { ok: true, data: { added: 99, failed: 1, rows } };
    },
  })], executor);
  const result = await tools.add_phrases.execute({}, options("large-write"));
  assert.equal(runs, 1);
  assert.deepEqual({ ...result, note: undefined }, { ok: true, added: 99, failed: 1, rows: [failed], note: undefined });
  assert.match(result.note, /only items that failed/u);
});

test("oversized input is refused before the trace", async () => {
  const tools = createAiChatTools([sharedTool({ inputSchema: z.strictObject({ note: z.string() }) })], {
    execute: () => assert.fail("oversized input must not reach the trace"),
  });
  const rejected = await tools.list_phrases.execute({ note: "я".repeat(5_000) }, options("large-input"));
  assert.equal(rejected.error, "tool_rejected");
});

test("a timeout stops waiting for an active call, and an aborted turn starts no call", async () => {
  let started;
  const running = new Promise((resolve) => { started = resolve; });
  let runs = 0;
  const tools = createAiChatTools([sharedTool({
    run() {
      runs += 1;
      started();
      return new Promise(() => {});
    },
  })], executor);
  const timeout = new DOMException("tool timed out", "TimeoutError");
  const controller = new AbortController();
  const active = tools.list_phrases.execute({}, options("active", controller.signal));
  await running;
  controller.abort(timeout);
  await assert.rejects(active, (error) => error === timeout);
  await assert.rejects(tools.list_phrases.execute({}, options("late", controller.signal)), (error) => error === timeout);
  assert.equal(runs, 1);
});

function entry(overrides = {}) {
  return {
    phraseId: "phrase-run",
    text: "run",
    status: "learning_now",
    sourceType: "preset",
    addedAt: "2026-08-29T10:00:00.000Z",
    updatedAt: "2026-08-29T11:00:00.000Z",
    meanings: [{
      id: "legacy",
      source: "legacy",
      translation: "бежать",
      context: "run every morning",
    }],
    meaningCount: 1,
    ...overrides,
  };
}

test("opening message presents recent vocabulary with translations without a model call", () => {
  const message = buildVocabularyOpeningMessage([
    entry(),
    entry({
      phraseId: "phrase-break-even",
      text: "break even",
      meanings: [],
      meaningCount: 0,
    }),
  ], ru);
  assert.match(message, /Недавно добавленные слова и фразы \(2\)/u);
  assert.match(message, /run — бежать/u);
  assert.match(message, /break even — перевод пока не сохранён/u);
  assert.match(message, /Хочешь потренировать/u);

  assert.match(
    buildVocabularyOpeningMessage([], ru),
    /В словаре пока нет слов/u,
  );

  const bounded = buildVocabularyOpeningMessage(Array.from(
    { length: 5 },
    (_, index) => entry({
      phraseId: `phrase-${index}`,
      text: `word-${index}-${"w".repeat(300)}`,
      meanings: Array.from({ length: 8 }, (_, meaningIndex) => ({
        id: `meaning-${index}-${meaningIndex}`,
        source: "personal",
        translation: `translation-${meaningIndex}-${"т".repeat(1_000)}`,
        context: "",
      })),
      meaningCount: 8,
    }),
  ), ru);
  assert.ok([...bounded].length <= 4_000);
  assert.match(bounded, /ещё 5/u);
});

test("the optional exercise read is single-use, shares the call budget and ends access to shared operations", async () => {
  let runs = 0;
  const shared = sharedTool({run:() => {runs++; return {ok:true,data:{}};}});
  const tools = createAiChatTools([shared],executor,undefined,"workbook");
  assert.deepEqual(await tools.read_last_exercise.execute({},options("read")),{ok:true,source:"workbook"});
  assert.equal((await tools.read_last_exercise.execute({},options("again"))).error,"tool_rejected");
  assert.equal((await tools.list_phrases.execute({},options("after"))).error,"tool_rejected");
  assert.equal(runs,0);
  const spent = createAiChatTools([shared],executor,undefined,"another");
  for (let i=0; i<AI_CHAT_MAX_TOOL_CALLS_PER_TURN; i++) await spent.list_phrases.execute({}, options(String(i)));
  assert.equal((await spent.read_last_exercise.execute({},options("over"))).error,"tool_rejected");
  assert.equal(runs,AI_CHAT_MAX_TOOL_CALLS_PER_TURN);
});
