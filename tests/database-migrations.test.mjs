import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import { getTableName } from "drizzle-orm";
import { getTableConfig } from "drizzle-orm/sqlite-core";
import * as schema from "../db/schema.ts";
import { applyMigrations, migrationNames } from "./helpers/migrations.mjs";

test("D1 migration numbers are unique, contiguous and sortable from 0000", () => {
  const names = migrationNames();
  assert.ok(names.length);
  for (const [number, name] of names.entries()) {
    assert.match(name, /^\d{4}_[a-z0-9_]+\.sql$/);
    assert.equal(name.slice(0, 4), String(number).padStart(4, "0"), name);
  }
});

function compareColumns(db, { name, columns, primaryKeys }) {
  const actual = db.prepare("SELECT * FROM pragma_table_xinfo(?)").all(name);
  const primary = primaryKeys.flatMap(key => key.columns).concat(columns.filter(col => col.primary));
  const names = list => list.map(col => col.name);
  assert.deepEqual(names(actual.filter(col => col.pk).sort((a, b) => a.pk - b.pk)), names(primary), name);
  assert.deepEqual(names(actual).sort(), names(columns).sort(), name);
  for (const column of columns) {
    const physical = actual.find(col => col.name === column.name);
    const label = `${name}.${column.name}`;
    assert.equal(physical.type.toLowerCase(), column.getSQLType().toLowerCase(), label);
    assert.equal(physical.hidden, column.generated ? (column.generated.mode === "stored" ? 3 : 2) : 0, label);
    // SQLite reports notnull=0 for an INTEGER PRIMARY KEY without an explicit NOT NULL.
    // 0035 also declared the gift key without NOT NULL. Do not silently extend that exception.
    if (label === "access_gifts.user_id") {
      assert.equal(physical.notnull, 0, "Remove this exception after migrating the gift key");
    } else if (!(physical.pk && physical.type.toUpperCase() === "INTEGER")) {
      assert.equal(Boolean(physical.notnull), column.notNull, label);
    }
  }
}

function compareReferences(db, { name, foreignKeys }) {
  const physical = db.prepare("SELECT * FROM pragma_foreign_key_list(?)").all(name);
  const actual = physical.map(fk => [fk.from, fk.table, fk.to, fk.on_delete.toLowerCase(), fk.on_update.toLowerCase()]);
  const expected = foreignKeys.flatMap(key => {
    const { columns, foreignColumns, foreignTable } = key.reference();
    return columns.map((col, i) => [
      col.name, getTableName(foreignTable), foreignColumns[i].name, key.onDelete ?? "no action", key.onUpdate ?? "no action",
    ]);
  });
  assert.deepEqual(actual.sort(), expected.sort(), name);
}

function compareIndexes(db, { name, indexes }) {
  const physical = db.prepare("SELECT * FROM pragma_index_list(?) WHERE origin='c'").all(name);
  const byName = new Map(physical.map(row => [row.name, row]));
  assert.deepEqual([...byName.keys()].sort(), indexes.map(index => index.config.name).sort(), name);
  for (const { config } of indexes) {
    const row = byName.get(config.name);
    assert.equal(Boolean(row.unique), config.unique, config.name);
    assert.equal(Boolean(row.partial), Boolean(config.where), config.name);
    const columns = db.prepare("SELECT name FROM pragma_index_info(?) ORDER BY seqno").all(config.name);
    assert.equal(columns.length, config.columns.length, config.name);
    // Expressions and sort directions have dedicated query-plan tests where they affect the result.
    config.columns.forEach((column, i) => {
      if (column.name) assert.equal(columns[i].name, column.name, config.name);
    });
  }
}

test("all migrations build the tables, columns, foreign keys and named indexes used by Drizzle", t => {
  const db = new DatabaseSync(":memory:");
  t.after(() => db.close());
  applyMigrations(db);
  assert.equal(db.prepare("PRAGMA foreign_keys").get().foreign_keys, 1);
  assert.deepEqual(db.prepare("PRAGMA foreign_key_check").all(), []);
  const tables = Object.values(schema).map(getTableConfig);
  const physical = db.prepare("SELECT name FROM sqlite_schema WHERE type='table' AND name NOT GLOB 'sqlite_*'").all();
  assert.deepEqual(physical.map(row => row.name).sort(), tables.map(table => table.name).sort());
  for (const table of tables) {
    compareColumns(db, table);
    compareReferences(db, table);
    compareIndexes(db, table);
  }
  assert.doesNotThrow(() => db.prepare("SELECT * FROM ai_reply_usage LIMIT 0").all());
});
