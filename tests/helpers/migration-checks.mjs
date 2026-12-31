import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { migrationNames } from "./migrations.mjs";

export function singleMigration(version) {
  const matches = migrationNames().filter(name => name.startsWith(version + "_"));
  assert.equal(matches.length, 1, "exactly one append-only " + version + " migration is required");
  const [name] = matches;
  const sql = readFileSync(new URL("../../drizzle/" + name, import.meta.url), "utf8");
  return { name, sql };
}

export function tableNames(db) {
  return db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'")
    .all()
    .map((row) => row.name);
}

export function indexColumns(db, tableName) {
  return new Map(db.prepare(`PRAGMA index_list('${tableName}')`).all().map((entry) => [
    entry.name,
    {
      columns: db.prepare(`PRAGMA index_info('${entry.name}')`).all().map((column) => column.name),
      unique: entry.unique === 1,
    },
  ]));
}
