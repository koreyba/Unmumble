import { db } from "./fixtures";

// Scope instrumentation to one caller. Competing operations use the original D1 binding.
export function observeDb(overrides: Partial<Pick<D1Database, "prepare" | "batch">>): D1Database {
  return {
    prepare: sql => db.prepare(sql),
    batch: statements => db.batch(statements),
    exec: query => db.exec(query),
    withSession: constraint => db.withSession(constraint),
    dump: () => { throw new Error("Unexpected database dump"); },
    ...overrides,
  };
}
