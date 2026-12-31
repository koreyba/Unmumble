// Count application statements, including each member of a batch. Ignore adapter bookkeeping.
export class D1Metrics {
  #entries = [];

  start(sql) {
    const entry = { sql, rows: null };
    this.#entries.push(entry);
    return entry;
  }

  get statementCount() {
    return this.#entries.length;
  }

  get statements() {
    return this.#entries.map(entry => entry.sql);
  }

  lastRowCount(marker) {
    return this.#entries.findLast(entry => entry.sql.includes(marker))?.rows ?? null;
  }

  reset() {
    this.#entries.length = 0;
  }
}
