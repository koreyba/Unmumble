import { expect, it } from "vitest";
import { cleanErrorContext, isPracticeTimestamp } from "@/lib/vocabulary/fsrs-engine";

it("validates errorContext and strict UTC millisecond timestamps", () => {
  expect(cleanErrorContext("again", null)).toEqual({ ok: true, value: "" });
  expect(cleanErrorContext("again", undefined)).toEqual({ ok: true, value: "" });
  expect(cleanErrorContext("again", "  wrong\n\tpreposition  ")).toEqual({ ok: true, value: "wrong preposition" });
  expect(cleanErrorContext("again", "a\u0085b\u200bc\u202ed\ufeffe")).toEqual({ ok: true, value: "a b c d e" });
  expect(cleanErrorContext("hard", "e\u0301".repeat(200))).toEqual({ ok: true, value: "\u00e9".repeat(200) });
  expect(cleanErrorContext("hard", "😀".repeat(200)).ok).toBe(true);
  expect(cleanErrorContext("hard", "😀".repeat(201)).ok).toBe(false);
  expect(cleanErrorContext("again", "x".repeat(201)).ok).toBe(false);
  expect(cleanErrorContext("good", "should fail").ok).toBe(false);
  expect(cleanErrorContext("easy", "should fail").ok).toBe(false);
  expect(cleanErrorContext("good", "   ")).toEqual({ ok: true, value: "" });
  expect(cleanErrorContext("easy", "\u200b")).toEqual({ ok: true, value: "" });

  expect(isPracticeTimestamp("2026-12-02T10:00:00.000Z")).toBe(true);
  expect(isPracticeTimestamp("2026-12-02 10:00:00")).toBe(false);
  expect(isPracticeTimestamp("2026-12-02T10:00:00Z")).toBe(false);
  expect(isPracticeTimestamp("2026-02-30T10:00:00.000Z")).toBe(false);
});
