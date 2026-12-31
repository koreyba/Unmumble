import type { Planner } from "./mutation-plans/input.ts";
import { addEntry } from "./mutation-plans/add-entry.ts";
import { changeState } from "./mutation-plans/change-state.ts";
import { updateMeaning } from "./mutation-plans/update-meaning.ts";

export * from "./mutation-plans/contracts.ts";

type PlannerOptions = Partial<Omit<Planner, "db">>;

function defaultCreateId(kind: "meaning" | "phrase") {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  const random = btoa(binary)
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replace(/=+$/u, "");
  return `${kind === "phrase" ? "p" : "m"}-${random}`;
}

export function createVocabularyMutationPlanner(
  db: D1Database,
  options: PlannerOptions = {},
) {
  const createId = options.createId || defaultCreateId;
  const now = options.now || (() => new Date().toISOString());
  return {
    planAddEntry: addEntry({ db, createId, now }),
    planChangeState: changeState({ db, now }),
    planUpdateMeaning: updateMeaning({ db, createId, now }),
  };
}
