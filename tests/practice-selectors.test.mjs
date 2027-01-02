import assert from "node:assert/strict";
import test from "node:test";
import {
  countMechanisms, countSources, groupCatalog, listCounts, sortedList,
} from "../app/components/workspace/practice-selectors.ts";

const analysis = {
  kind: "atom", mechanisms: ["elision", "reduction"], pattern: "[tell him]", ipa: "tɛlɪm", rank: 2,
};
const phrases = Object.freeze([
  { id: "c", text: "tell him", status: "learnt", sourceType: "catalog", analysis },
  { id: "b", text: "tell him", status: "learnt", sourceType: "custom", translation: "передай ему" },
  { id: "a", text: "take it", status: "pick", sourceType: "catalog", analysis: {
    ...analysis, mechanisms: ["elision"], pattern: "take it", ipa: "teɪk ɪt", rank: 1,
  } },
  { id: "d", text: "tell him", status: "learnt", sourceType: "legacy" },
].map(Object.freeze));

const options = {
  surface: "library", activeFormat: "atom", catalogSearch: "", selectedMechanisms: new Set(),
  activeTab: "learnt", phraseSort: "recommended", practiceSources: new Set(["custom", "catalog"]),
};
const ids = items => items.map(item => item.id);

test("catalog counts and groups include saved cards, each matching mechanism and the original order", () => {
  const { counts, formatCounts } = listCounts(phrases);
  assert.deepEqual(counts, { pick: 1, to_learn: 0, learning_now: 0, learnt: 3 });
  assert.equal(formatCounts.atom, 2);
  assert.equal(countMechanisms(phrases, "atom").elision, 2);
  assert.equal(countMechanisms(phrases, "atom").reduction, 1);
  const rows = sortedList(phrases, options);
  assert.deepEqual(ids(rows), ["a", "c"]);
  const groups = groupCatalog(rows, true, key => key, options);
  assert.deepEqual(groups.map(group => [group.key, ids(group.rows)]), [
    ["elision", ["a", "c"]], ["reduction", ["c"]],
  ]);
  const matching = { ...options, catalogSearch: " TƐL " };
  const subset = sortedList(phrases, matching);
  assert.deepEqual(ids(subset), ["c"]);
  assert.deepEqual(groupCatalog(subset, true, key => key, matching).map(group => group.key), ["filtered"]);
});

test("Practice keeps word variants, sorts equal timestamps by id and treats legacy as catalog", () => {
  const practice = { ...options, surface: "practice", phraseSort: "added_desc" };
  assert.deepEqual(countSources(phrases, "learnt"), { catalog: 2, custom: 1 });
  assert.deepEqual(ids(sortedList(phrases, practice)), ["b", "c", "d"]);
  const filtered = { ...practice, practiceSources: new Set(["catalog"]) };
  assert.deepEqual(ids(sortedList(phrases, filtered)), ["c", "d"]);
  assert.deepEqual(ids(sortedList(phrases, { ...filtered, selectedMechanisms: new Set(["reduction"]) })), ["c"]);
});

test("the Library matches German umlauts typed as combining characters", () => {
  const cards = [{ id: "de-005", text: "Bis später", analysis: { kind: "lexicon", mechanisms: [], pattern: "", ipa: "" } }];
  for (const form of ["NFC", "NFD"]) {
    const search = { ...options, activeFormat: "lexicon", catalogSearch: "SPÄTER".normalize(form) };
    assert.deepEqual(ids(sortedList(cards, search)), ["de-005"]);
  }
});
