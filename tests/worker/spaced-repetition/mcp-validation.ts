import { expect, it } from "vitest";
import { INVALID_TIME_ZONE_ERROR } from "@/lib/vocabulary/page-filters";
import { callMcp } from "./mcp";

it("rejects invalid MCP practice entries and records a valid one", async () => {
  // Schema/input rejections over MCP.
  expect((await callMcp("get_review_candidates", { category: "to_learn" })).isError).toBe(true);
  expect((await callMcp("log_practice", { entries: [] })).isError).toBe(true);
  expect((await callMcp("log_practice", { entries: [{ phraseId: "c-delete-me", rating: "bad" }] })).isError).toBe(true);
  expect((await callMcp("log_practice", { entries: [{ phraseId: "c-delete-me", rating: "easy", extra: 1 }] })).isError).toBe(true);
  const logViaMcp = await callMcp("log_practice", { entries: [{ phraseId: "c-delete-me", rating: "easy" }] });
  expect(logViaMcp.isError).not.toBe(true);
  expect(logViaMcp.structuredContent).toMatchObject({ recorded: 1, updated: 0, failed: 0 });
});

it("validates named time zones for MCP review candidates", async () => {
  // MCP get_review_candidates validates timeZone strictly and accepts valid IANA zones.
  const validMcp = await callMcp("get_review_candidates", { timeZone: "Europe/Zagreb", includeNew: false });
  expect(validMcp.isError).not.toBe(true);
  const badMcp = await callMcp("get_review_candidates", { timeZone: "Mars/Olympus" });
  expect(badMcp.isError).toBe(true);
  expect(badMcp.content?.[0]?.text).toBe(INVALID_TIME_ZONE_ERROR);
  expect((await callMcp("get_review_candidates", { timeZone: "+02:00" })).isError).toBe(true);
  expect((await callMcp("get_review_candidates", { timeZone: null })).isError).toBe(true);
  expect((await callMcp("get_review_candidates", { timeZone: "" })).isError).toBe(true);
  expect((await callMcp("get_review_candidates", { timeZone: `${" ".repeat(62)}UTC` })).isError).toBe(true);
});
