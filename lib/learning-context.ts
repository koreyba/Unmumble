import { AsyncLocalStorage } from "node:async_hooks";
import { isLearningLanguage, type LearningLanguage } from "./learning-language.ts";

const course = new AsyncLocalStorage<LearningLanguage>();

// A request (including its streamed turn and background translations) stays
// in one course. Account identity, quotas and entitlements are never rewritten.
export function withLearningLanguage<T>(language: LearningLanguage, run: () => T): T {
  if (!isLearningLanguage(language)) throw new TypeError("Unsupported learning language");
  return course.run(language, run);
}

export function learningLanguage(): LearningLanguage {
  return course.getStore() ?? "en";
}

// Only fixed registry keys, never request text, are interpolated into SQL.
export function languageFilter(alias = "") {
  if (alias && !/^[a-zA-Z_][a-zA-Z_0-9]*$/.test(alias)) throw new TypeError("Invalid table alias");
  return `${alias ? alias + "." : ""}learning_language = '${learningLanguage()}'`;
}
