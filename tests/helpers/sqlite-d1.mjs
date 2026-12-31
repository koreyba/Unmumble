import { DatabaseSync } from "node:sqlite";
import { D1Faults } from "./d1-faults.mjs";
import { D1Metrics } from "./d1-metrics.mjs";
import { applyMigrations } from "./migrations.mjs";

// A fresh database per fixture. Historical tests may choose the last applied migration.
export function migratedSqlite(range) {
  const sqlite = new DatabaseSync(":memory:");
  try {
    sqlite.exec("PRAGMA foreign_keys = ON");
    applyMigrations(sqlite, range);
    return sqlite;
  } catch (error) {
    sqlite.close();
    throw error;
  }
}

class Statement {
  constructor(db, sql, bindings = []) {
    this.db = db;
    this.sql = sql;
    this.bindings = bindings;
  }

  bind(...bindings) {
    return new Statement(this.db, this.sql, bindings);
  }

  async first(column) {
    const [row] = this.db.execute(this).results;
    if (!row) return null;
    if (column === undefined) return row;
    if (!Object.hasOwn(row, column)) throw new Error(`D1_COLUMN_NOTFOUND: ${column}`);
    return row[column];
  }

  async all() {
    return this.db.execute(this);
  }

  async run() {
    const result = this.db.execute(this);
    this.db.faults?.afterCommit("run");
    return result;
  }
}

// Only the D1 surface used by the Node suites. Keep semantics in sync with d1-contract.ts.
export class SQLiteD1Database {
  constructor(sqlite, { faults = false, metrics = false } = {}) {
    this.sqlite = sqlite;
    this.faults = faults ? new D1Faults(sqlite) : null;
    this.metrics = metrics ? new D1Metrics() : null;
    this.total = sqlite.prepare("SELECT total_changes() AS count");
  }

  prepare(sql) {
    return new Statement(this, sql);
  }

  execute(statement, index) {
    if (statement.db !== this) throw new Error("Statement belongs to another database.");
    const { sql, bindings } = statement;
    this.faults?.beforeStatement(sql, index);
    const record = this.metrics?.start(sql);
    // SQLite itself distinguishes reads, writes, WITH and RETURNING. Connection totals
    // include cascades, while SQL changes() still sees only the direct previous write.
    const before = this.total.get().count;
    const results = this.sqlite.prepare(sql).all(...bindings).map(row => ({ ...row }));
    if (record) record.rows = results.length;
    return { success: true, results, meta: { changes: this.total.get().count - before } };
  }

  async batch(statements) {
    const competingWrite = this.faults?.beforeBatch(statements);
    if (competingWrite) await competingWrite;
    this.sqlite.exec("BEGIN IMMEDIATE");
    let results;
    try {
      results = statements.map((statement, index) => this.execute(statement, index));
      this.sqlite.exec("COMMIT");
    } catch (error) {
      if (this.sqlite.isTransaction !== false) this.sqlite.exec("ROLLBACK");
      throw error;
    }
    // A lost response must never undo a durable transaction.
    this.faults?.afterCommit("batch");
    return results;
  }
}
