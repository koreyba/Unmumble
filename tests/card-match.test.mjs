import test from "node:test";
import assert from "node:assert/strict";
import { translationKey, translationMatch } from "../lib/vocabulary/card-match.ts";

test("translations are sets of complete comma-separated alternatives", () => {
  const saved = "Управлять, руководить";
  assert.equal(translationKey(" руководить, УПРАВЛЯТЬ, управлять , "), translationKey(saved));
  assert.equal(translationKey("Я, Z, ä, A"), "a,z,ä,я");
  for (const [candidate, expected] of [
    ["руководить, управлять", "saved"], ["управлять", "saved"], ["бегать", "none"],
    ["управлять, заведовать", "partial"], ["править", "none"], ["управлять компанией", "none"],
    ["", "none"], [", ,", "none"],
  ]) assert.equal(translationMatch(candidate, saved), expected, candidate);
  assert.equal(translationMatch("идти  на  риск", "рисковать, идти на риск"), "saved");
  assert.equal(translationMatch("кот", "коты, скот"), "none");
  assert.equal(translationMatch("cafe\u0301", "Café"), "saved");
});
