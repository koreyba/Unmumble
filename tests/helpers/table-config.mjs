import assert from "node:assert/strict";
import { getTableName } from "drizzle-orm";
import { getTableConfig } from "drizzle-orm/sqlite-core";

import * as schema from "../../db/schema.ts";

export function tableConfig(exportName, tableName) {
  const table = schema[exportName];
  assert.ok(table, `db/schema.ts must export ${exportName}`);
  assert.equal(getTableName(table), tableName);
  return getTableConfig(table);
}

export function columnMap(config) {
  return new Map(config.columns.map((column) => [column.name, column]));
}

export function indexMap(config) {
  return new Map(config.indexes.map((entry) => [entry.config.name, {
    columns: entry.config.columns.map((column) => column.name),
    unique: entry.config.unique,
  }]));
}

export function assertRequiredColumns(config, names) {
  const columns = columnMap(config);
  for (const name of names) {
    assert.ok(columns.has(name), `${config.name} must contain ${name}`);
    assert.equal(columns.get(name).notNull, true, `${config.name}.${name} must be required`);
  }
}
