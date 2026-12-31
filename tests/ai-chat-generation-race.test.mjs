import assert from "node:assert/strict";
import test from "node:test";
import { startAiChatGeneration } from "../lib/ai-chat/generation.ts";

for (const first of ["completion", "disconnect"]) {
  test(`late callbacks wait for an in-flight ${first} without another provider call`, async () => {
    const writing = Promise.withResolvers();
    const release = Promise.withResolvers();
    const writes = [];
    const persist = async (result) => {
      writes.push(result);
      writing.resolve();
      await release.promise;
      return true;
    };
    const requests = [];
    const timer = {};
    const cleared = [];
    const stream = startAiChatGeneration({
      prompt: { id: "practice", version: "1", messages: [] },
      pendingAssistant: { id: "reply" },
      runtime: {
        provenance: { provider: "test", model: "test/model" },
        timeout: { firstChunkMs: 100 },
        normalizeTelemetry: () => ({}),
        mapFailure: () => ({ code: "provider_failed" }),
      },
      repository: {
        completePendingAssistant: ({ text }) => persist(text),
        failPendingAssistant: ({ errorCode }) => persist(errorCode),
      },
    }, {
      streamText(options) {
        requests.push(options);
        return { stream: new ReadableStream() };
      },
      toUIMessageStream: ({ stream }) => stream,
      scheduleTimeout: () => timer,
      clearScheduledTimeout: (handle) => cleared.push(handle),
    });

    const [provider] = requests;
    const complete = () => provider.onEnd({
      finishReason: "stop", usage: {}, steps: [{ text: "Saved answer" }],
    });
    const disconnect = () => stream.cancel();
    const [start, late] = first === "completion" ? [complete, disconnect] : [disconnect, complete];
    const pending = start();
    await writing.promise;
    const conflict = late();
    const error = provider.onError({ error: new Error("late failure") });
    const abort = provider.onAbort({ steps: [] });
    const expected = first === "completion" ? "Saved answer" : "generation_interrupted";
    assert.deepEqual(writes, [expected]);
    release.resolve();
    await Promise.all([pending, conflict, error, abort]);
    await complete();
    assert.deepEqual(writes, [expected]);
    assert.deepEqual(cleared, [timer]);
    assert.equal(requests.length, 1);
    assert.equal(provider.maxRetries, 0);
  });
}
