import { expect, it } from "vitest";
import { seedReviewedMeanings } from "./fixtures";
import { callMcp } from "./mcp";

it("paginates history, validates MCP cursors and keeps events private to their owner", async () => {
  await seedReviewedMeanings();
  const history1 = await callMcp("get_practice_history", { phraseId: "c-learn-1", limit: 1 });
  expect(history1.isError).not.toBe(true);
  const page1 = history1.structuredContent as {
    entries: Array<{ eventId: string; rating: string; errorContext: string; practicedAt: string }>;
    nextCursor: { phraseId: string; practicedAt: string; eventId: string };
    hasMore: boolean;
  };
  expect(page1.hasMore).toBe(true);
  expect(page1.entries).toHaveLength(1);
  expect(page1.nextCursor).toEqual({
    phraseId: "c-learn-1",
    practicedAt: "2026-12-02T10:20:00.000Z",
    eventId: page1.entries[0].eventId,
  });
  expect(page1.entries[0].rating).toBe("good");

  const history2 = await callMcp("get_practice_history", { phraseId: "c-learn-1", limit: 1, cursor: page1.nextCursor });
  expect(history2.isError).not.toBe(true);
  expect(history2.structuredContent).toMatchObject({ hasMore: false, nextCursor: null });
  expect((history2.structuredContent?.entries as Array<{ rating: string; errorContext: string }>)[0])
    .toMatchObject({ rating: "again", errorContext: "blanked out" });

  // Strict cursor validation, mismatched phraseId, and cross-user isolation.
  expect((await callMcp("get_practice_history", { phraseId: "c-learn-2", cursor: page1.nextCursor })).isError).toBe(true);
  expect((await callMcp("get_practice_history", {
    phraseId: "c-learn-1",
    cursor: { ...page1.nextCursor, practicedAt: "2026-12-02 10:00:00" },
  })).isError).toBe(true);
  expect((await callMcp("get_practice_history", { phraseId: "c-learn-1" }, "bob")).isError).toBe(true);
  expect((await callMcp("delete_practice_event", { phraseId: "c-learn-1", eventId: page1.entries[0].eventId }, "bob")).isError).toBe(true);
  // Valid eventId with wrong phraseId must fail.
  expect((await callMcp("delete_practice_event", { phraseId: "c-learn-2", eventId: page1.entries[0].eventId })).isError).toBe(true);

  // get_phrase exposes compact practice summary and hides raw FSRS internals.
  const phrase = await callMcp("get_phrase", { phraseId: "c-learn-1" });
  expect(phrase.structuredContent?.practice).toMatchObject({
    practiceCount: 2,
    successCount: 1,
    failureCount: 1,
    lastErrorContext: "blanked out",
  });
  expect(phrase.structuredContent?.practice).not.toHaveProperty("fsrs_stability");
  expect((await callMcp("get_phrase", { phraseId: "c-to-learn" })).structuredContent?.practice).toBeNull();
});

it("clears practice on deleting the last event via MCP and rejects a repeated deletion", async () => {
  await seedReviewedMeanings();
  // Delete final event on c-learn-2 via MCP -> resets practice to null.
  const learn2Hist = await callMcp("get_practice_history", { phraseId: "c-learn-2" });
  const learn2EventId = (learn2Hist.structuredContent?.entries as Array<{ eventId: string }>)[0].eventId;
  const cleared = await callMcp("delete_practice_event", { phraseId: "c-learn-2", eventId: learn2EventId });
  expect(cleared.isError).not.toBe(true);
  expect(cleared.structuredContent?.practice).toBeNull();
  expect((await callMcp("delete_practice_event", { phraseId: "c-learn-2", eventId: learn2EventId })).isError).toBe(true);
});
