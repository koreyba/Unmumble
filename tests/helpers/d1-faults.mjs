import assert from "node:assert/strict";

// Faults are scoped to one database, and disarmed before throwing or nesting another batch.
export class D1Faults {
  beforeSql = null;
  interleave = null;
  loseNextCommit = null;
  #failure = null;
  #lostResponse = null;

  constructor(sqlite) {
    this.sqlite = sqlite;
  }

  failAtBatchIndex(index, message = "Simulated D1 batch failure.") {
    this.#failure = { index, message };
  }

  // Match durable state so unrelated batches cannot consume the fault.
  loseResponseWhen(sql, ...bindings) {
    const check = this.sqlite.prepare(sql);
    assert.equal(check.get(...bindings), undefined, "Expected a new write");
    const fault = { hits: 0 };
    this.#lostResponse = () => {
      if (!check.get(...bindings)) return;
      this.#lostResponse = null;
      fault.hits++;
      throw new Error("Simulated ambiguous response after D1 commit.");
    };
    return fault;
  }

  beforeBatch(statements) {
    const pending = this.interleave;
    if (pending && statements.some(({ sql }) => sql.includes(pending.marker))) {
      this.interleave = null;
      return pending.action();
    }
  }

  beforeStatement(sql, index) {
    if (this.#failure && index === this.#failure.index) {
      const { message } = this.#failure;
      this.#failure = null;
      throw new Error(message);
    }
    if (this.beforeSql && sql.includes(this.beforeSql)) {
      this.beforeSql = null;
      throw new Error("Simulated D1 statement failure before commit.");
    }
  }

  afterCommit(kind) {
    if (kind === this.loseNextCommit) {
      this.loseNextCommit = null;
      throw new Error(`Simulated ambiguous response after D1 ${kind} commit.`);
    }
    if (kind === "batch") this.#lostResponse?.();
  }
}
