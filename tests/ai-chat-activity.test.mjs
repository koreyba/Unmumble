import assert from "node:assert/strict";
import test from "node:test";
import { MockLanguageModelV3, MockLanguageModelV4, convertArrayToReadableStream } from "ai/test";
import { z } from "zod";
import { isChatActivity } from "../lib/ai-chat/activity/contract.ts";
import { createChatActivity } from "../lib/ai-chat/activity/server.ts";
import { startAiChatGeneration } from "../lib/ai-chat/generation.ts";
import { createAiChatTools } from "../lib/ai-chat/tools.ts";
import { createHarness } from "./helpers/chat-generation.mjs";

const opening = "```unmumble-v1\n";
const finish = (unified = "stop") => ({
  type: "finish", finishReason: { unified, raw: "PRIVATE_REASON" },
  usage: { inputTokens: { total: 3 }, outputTokens: { total: 8 } },
});
const textChunks = (...parts) => [
  { type: "text-start", id: "PRIVATE_TEXT" },
  ...parts.map(delta => ({ type: "text-delta", id: "PRIVATE_TEXT", delta })),
  { type: "text-end", id: "PRIVATE_TEXT" },
  finish(),
];

function live(Model, steps, feedback = false) {
  const { calls, input } = createHarness();
  input.previewText = true;
  input.activity = createChatActivity(feedback);
  input.runtime.model = new Model({
    provider: "unrelated-provider", modelId: "unrelated-model",
    doStream: async () => ({ stream: convertArrayToReadableStream(steps.shift()) }),
  });
  input.tools = {};
  return { calls, input };
}

async function collect(input) {
  const chunks = [];
  const phases = [];
  for await (const chunk of startAiChatGeneration(input)) {
    if (chunk.type === "data-activity") {
      assert.ok(isChatActivity(chunk.data));
      assert.deepEqual(chunk, { type: "data-activity", data: chunk.data, transient: true });
      phases.push(chunk.data);
    }
    chunks.push(chunk);
  }
  assert.equal(chunks[0].type, "start");
  assert.equal(chunks.at(-1).type, "finish");
  assert.doesNotMatch(JSON.stringify(chunks), /PRIVATE|unrelated|list_phrases/);
  return phases;
}

for (const Model of [MockLanguageModelV3, MockLanguageModelV4]) {
  test(Model.name + " supports plain replies and optional reasoning without exposing it", async () => {
    for (const reasoning of [false, true]) {
      const prefix = reasoning ? [
        { type: "reasoning-start", id: "PRIVATE_ID" },
        { type: "reasoning-delta", id: "PRIVATE_ID", delta: "PRIVATE_THOUGHT" },
        { type: "reasoning-end", id: "PRIVATE_ID" },
      ] : [];
      const { calls, input } = live(Model, [[...prefix, ...textChunks("Hello", " there")]]);
      assert.deepEqual(await collect(input), [
        "waiting", ...reasoning ? ["thinking", "waiting"] : [], "writing", "finishing",
      ]);
      assert.equal(calls.completions.length, 1);
      assert.equal(calls.completions[0].text, "Hello there");
    }
  });
}

test("only executing tools report activity and the next step can write an exercise", async () => {
  const { input, calls } = live(MockLanguageModelV4, [[
    { type: "tool-call", toolCallId: "PRIVATE_CALL", toolName: "list_phrases", input: "{}" },
    finish("tool-calls"),
  ], textChunks("Try this.\n", ...opening, "exercise source\n```")]);
  input.tools = createAiChatTools([{
    name: "list_phrases", description: "PRIVATE_DESCRIPTION", inputSchema: z.strictObject({}),
    annotations: { readOnlyHint: true },
    run: async () => ({ ok: true, data: { items: ["PRIVATE_CARD"] } }),
  }], { execute: task => task.run() }, undefined, undefined, input.activity.onTool);
  assert.deepEqual(await collect(input), ["waiting", "vocabulary", "waiting", "writing", "exercise", "finishing"]);
  assert.equal(calls.completions[0].text, "Try this.\n" + opening + "exercise source\n```");
});

test("feedback, tools, generic fallback and cancellation are local to the attempt", async () => {
  const { input } = live(MockLanguageModelV4, [textChunks("Well done!")], true);
  assert.deepEqual(await collect(input), ["checking", "writing", "finishing"]);
  const activity = createChatActivity(false);
  const phases = [];
  activity.connect(phase => phases.push(phase));
  activity.onTool("get_review_candidates");
  activity.onTool(null);
  activity.onTool("a_new_action");
  activity.onTool(null);
  activity.disconnect();
  activity.text("late");
  assert.deepEqual(phases, ["waiting", "progress", "waiting", "tool", "waiting"]);
  assert.equal(isChatActivity("a_new_action"), false);
  assert.equal(isChatActivity({ data: "progress" }), false);
  assert.equal(isChatActivity("__proto__"), false);
});

test("no work is announced for replayed, rejected or over-budget calls", async () => {
  const started = [];
  const tools = createAiChatTools([{
    name: "list_phrases", description: "Read.", inputSchema: z.strictObject({}),
    annotations: { readOnlyHint: true }, run: async () => ({ ok: true, data: {} }),
  }], {
    execute: task => task.providerToolCallId === "1" ? task.run() : { ok: true },
  }, undefined, undefined, name => started.push(name));
  await Promise.all(Array.from({ length: 8 }, (_, i) =>
    tools.list_phrases.execute({}, { toolCallId: String(i) })));
  assert.deepEqual(started, ["list_phrases", null]);
});

test("only a complete opening line starts an exercise, independent of chunk boundaries", () => {
  for (const prefix of ["", "Try it.\n"]) {
    for (let split = 0; split <= opening.length; split++) {
      const activity = createChatActivity(false);
      const events = [];
      activity.connect(event => events.push(event));
      activity.text(prefix + opening.slice(0, split));
      assert.equal(events.includes("exercise"), split === opening.length);
      activity.text(opening.slice(split) + "source");
      assert.equal(events.at(-1), "exercise");
      activity.text("\n``");
      activity.text("`\nMore text");
      assert.equal(events.at(-1), "writing");
    }
  }
  for (const ordinary of ["```js\n", "```unmumble-v10\n", "Inline " + opening, "```\n```\n" + opening]) {
    const activity = createChatActivity(false);
    const phases = [];
    activity.connect(phase => phases.push(phase));
    for (const character of ordinary) activity.text(character);
    assert.deepEqual(phases, ["waiting", "writing"]);
  }
});

test("the first exercise line can follow a tool step that also contained prose", () => {
  const activity = createChatActivity(false);
  const phases = [];
  activity.connect(phase => phases.push(phase));
  activity.step();
  activity.text("Let me check.");
  activity.onTool("get_phrase");
  activity.onTool(null);
  activity.step();
  activity.text("   ");
  activity.text(" " + opening);
  assert.deepEqual(phases, ["waiting", "writing", "vocabulary", "waiting", "exercise"]);
});

test("a broken listener cannot block a tool run or trigger a second attempt", async () => {
  const activity = createChatActivity(false);
  let count = 0;
  activity.connect(phase => { if (phase === "tool") throw new Error("Disconnected"); });
  const tools = createAiChatTools([{
    name: "new_action", inputSchema: z.strictObject({}), annotations: { readOnlyHint: false },
    run: async () => ({ ok: true, data: { count: ++count } }),
  }], { execute: task => task.run() }, undefined, undefined, activity.onTool);
  assert.deepEqual(await tools.new_action.execute({}, { toolCallId: "one" }), { ok: true, count: 1 });
  assert.equal(count, 1);
});

test("a stopped stream detaches even while an operation is pending", async () => {
  const { input } = live(MockLanguageModelV4, []);
  const source = new TransformStream();
  input.runtime.model = new MockLanguageModelV4({ doStream: async () => ({ stream: source.readable }) });
  const reader = startAiChatGeneration(input).getReader();
  assert.equal((await reader.read()).value.type, "start");
  assert.equal((await reader.read()).value.data, "waiting");
  input.activity.onTool("list_phrases");
  assert.equal((await reader.read()).value.data, "vocabulary");
  await reader.cancel();
  await source.writable.close().catch(() => undefined);
  input.activity.onTool(null);
  assert.equal((await reader.read()).done, true);
});
