import assert from "node:assert/strict";
import test from "node:test";
import { createOpenRouter } from "@openrouter/ai-sdk-provider";
import { MockLanguageModelV3, MockLanguageModelV4, convertArrayToReadableStream } from "ai/test";
import { z } from "zod";
import { isChatActivity } from "../lib/ai-chat/activity/contract.ts";
import { createChatActivity } from "../lib/ai-chat/activity/server.ts";
import { startAiChatGeneration } from "../lib/ai-chat/generation.ts";
import { withConsumerCancellation } from "../lib/ai-chat/generation/public-stream.ts";
import { AI_CHAT_OPENROUTER_MODELS, createAiChatRuntime } from "../lib/ai-chat/runtime.ts";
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
        "waiting", ...reasoning ? ["thinking", "waiting"] : [], "writing",
      ]);
      assert.equal(calls.completions.length, 1);
      assert.equal(calls.completions[0].text, "Hello there");
    }
  });
}

test("the configured OpenRouter adapter reports thinking only when the stream signals it", async () => {
  const model = AI_CHAT_OPENROUTER_MODELS[0];
  for (const reasoning of [false, true]) {
    const deltas = [
      ...(reasoning ? [{ reasoning: "PRIVATE_REASONING" }] : []),
      { content: "Hello" }, {},
    ];
    const stream = deltas.map((delta, index) => "data: " + JSON.stringify({
      id: "response", object: "chat.completion.chunk", created: 1, model,
      choices: [{ index: 0, delta, finish_reason: index === deltas.length - 1 ? "stop" : null }],
    }) + "\n\n").join("") + "data: [DONE]\n\n";
    const runtime = createAiChatRuntime({ apiKey: "test", model }, {
      createOpenRouter: options => createOpenRouter({
        ...options,
        fetch: async () => new Response(stream, { headers: { "content-type": "text/event-stream" } }),
      }),
    });
    assert.ok(runtime.ok);
    const { input, calls } = createHarness();
    input.runtime = runtime.value;
    input.previewText = true;
    input.activity = createChatActivity(false);
    input.tools = {};
    assert.deepEqual(await collect(input), [
      "waiting", ...reasoning ? ["thinking", "waiting"] : [], "writing",
    ]);
    assert.equal(calls.completions[0].text, "Hello");
  }
});

test("a quick lookup stays on the base cue before the next step writes an exercise", async () => {
  const { input, calls } = live(MockLanguageModelV4, [[
    { type: "tool-call", toolCallId: "PRIVATE_CALL", toolName: "list_phrases", input: "{}" },
    finish("tool-calls"),
  ], textChunks("Try this.\n", ...opening, "exercise source\n```")]);
  input.tools = createAiChatTools([{
    name: "list_phrases", description: "PRIVATE_DESCRIPTION", inputSchema: z.strictObject({}),
    annotations: { readOnlyHint: true },
    run: async () => ({ ok: true, data: { items: ["PRIVATE_CARD"] } }),
  }], { execute: task => task.run() }, undefined, undefined, input.activity.onTool);
  assert.deepEqual(await collect(input), ["waiting", "writing", "exercise"]);
  assert.equal(calls.completions[0].text, "Try this.\n" + opening + "exercise source\n```");
});

test("feedback, tools, generic fallback and cancellation are local to the attempt", async () => {
  const { input } = live(MockLanguageModelV4, [textChunks("Well done!")], true);
  assert.deepEqual(await collect(input), ["checking", "writing"]);
  const activity = createChatActivity(false);
  const phases = [];
  activity.connect(phase => phases.push(phase));
  activity.onTool("get_review_candidates");
  activity.onTool(null);
  activity.onTool("a_new_action");
  activity.onTool(null);
  activity.disconnect();
  activity.text("late");
  assert.deepEqual(phases, ["waiting"]);
  assert.equal(isChatActivity("a_new_action"), false);
  assert.equal(isChatActivity({ data: "progress" }), false);
  assert.equal(isChatActivity("__proto__"), false);
});

test("only imports with possible translation or multiple batches interrupt the base cue", () => {
  const activity = createChatActivity(false);
  const phases = [];
  activity.connect(phase => phases.push(phase));
  const card = { text: "example", translation: "пример" };
  for (const phrases of [[card], [{ text: "" }], Array(10).fill(card)]) {
    activity.onTool("add_phrases", { phrases });
    activity.onTool(null);
  }
  assert.deepEqual(phases, ["waiting"]);
  for (const phrases of [[{ text: "example" }], Array(11).fill(card)]) {
    activity.onTool("add_phrases", { phrases });
    activity.onTool(null);
    activity.onTool("list_phrases");
    activity.onTool(null);
  }
  assert.deepEqual(phases, ["waiting", "tool", "waiting", "tool", "waiting"]);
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
      if (!prefix) assert.deepEqual(events, ["waiting", "exercise"]);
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
  for (let split = 0; split <= opening.length; split++) {
    const activity = createChatActivity(false);
    const phases = [];
    activity.connect(phase => phases.push(phase));
    activity.step();
    activity.text("Let me check.");
    activity.onTool("get_phrase");
    activity.onTool(null);
    activity.step();
    activity.text("   ");
    activity.text(" " + opening.slice(0, split));
    activity.text(opening.slice(split) + "source");
    assert.deepEqual(phases, ["waiting", "writing", "waiting", "exercise"]);
  }
});

test("late reasoning boundaries leave writing intact until an exercise read actually runs", async () => {
  const activity = createChatActivity(false);
  const phases = [];
  activity.connect(phase => phases.push(phase));
  activity.reasoning(true);
  activity.text("Let me check.");
  activity.reasoning(false);
  assert.deepEqual(phases, ["waiting", "thinking", "writing"]);
  const tools = createAiChatTools([], {}, undefined, "workbook", activity.onTool);
  await tools.read_last_exercise.execute({}, { toolCallId: "read" });
  assert.equal(phases.at(-1), "waiting");
  activity.text("Here is a change.");
  await tools.read_last_exercise.execute({}, { toolCallId: "rejected" });
  assert.equal(phases.at(-1), "writing");
});

test("a paused reader receives only the latest pending phase, preserving every reply chunk", async () => {
  const activity = createChatActivity(false);
  const source = new TransformStream();
  const writer = source.writable.getWriter();
  const reader = withConsumerCancellation(source.readable, () => {}, async () => {}, activity).getReader();
  await writer.write({ type: "start" });
  assert.equal((await reader.read()).value.type, "start");
  assert.equal((await reader.read()).value.data, "waiting");
  activity.reasoning(true);
  for (let i = 0; i < 200; i++) {
    activity.reasoning(false);
    activity.reasoning(true);
  }
  activity.text("Hello");
  assert.equal((await reader.read()).value.data, "thinking");
  assert.equal((await reader.read()).value.data, "writing");
  for (const chunk of [{ type: "text-start", id: "1" }, { type: "text-delta", id: "1", delta: "Hello" },
    { type: "text-end", id: "1" }, { type: "finish" }]) {
    await writer.write(chunk);
    assert.deepEqual((await reader.read()).value, chunk);
  }
  await writer.close();
  assert.equal((await reader.read()).done, true);
});

test("a broken listener cannot block a tool run or trigger a second attempt", async () => {
  const activity = createChatActivity(false);
  let count = 0;
  activity.connect(phase => { if (phase === "tool") throw new Error("Disconnected"); });
  const tools = createAiChatTools([{
    name: "add_phrases", inputSchema: z.strictObject({ phrases: z.array(z.object({ text: z.string() })) }), annotations: { readOnlyHint: false },
    run: async () => ({ ok: true, data: { count: ++count } }),
  }], { execute: task => task.run() }, undefined, undefined, activity.onTool);
  assert.deepEqual(await tools.add_phrases.execute({ phrases: [{ text: "example" }] }, { toolCallId: "one" }), { ok: true, count: 1 });
  assert.equal(count, 1);
});

test("a stopped stream detaches even while an operation is pending", async () => {
  const { input } = live(MockLanguageModelV4, []);
  const source = new TransformStream();
  input.runtime.model = new MockLanguageModelV4({ doStream: async () => ({ stream: source.readable }) });
  const reader = startAiChatGeneration(input).getReader();
  assert.equal((await reader.read()).value.type, "start");
  assert.equal((await reader.read()).value.data, "waiting");
  input.activity.onTool("add_phrases", { phrases: [{ text: "example" }] });
  assert.equal((await reader.read()).value.data, "tool");
  await reader.cancel();
  await source.writable.close().catch(() => undefined);
  input.activity.onTool(null);
  assert.equal((await reader.read()).done, true);
});
