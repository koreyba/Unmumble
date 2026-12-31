import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import { d1Contract } from "./helpers/d1-contract.ts";
import { SQLiteD1Database } from "./helpers/sqlite-d1.mjs";

function fixture(t) {
  const sqlite = new DatabaseSync(":memory:");
  t.after(() => sqlite.close());
  sqlite.exec("PRAGMA foreign_keys = ON; CREATE TABLE items(id INTEGER PRIMARY KEY)");
  const db = new SQLiteD1Database(sqlite, { faults: true, metrics: true });
  const insert = db.prepare("INSERT INTO items VALUES (?)");
  const values = () => sqlite.prepare("SELECT id FROM items ORDER BY id").all().map(row => row.id);
  return { db, insert, values };
}

for (const [name, check] of Object.entries(d1Contract)) {
  test(name, t => check(fixture(t).db));
}

test("adapter releases a transaction rejected by a deferred foreign key at commit", async t => {
  const { db } = fixture(t);
  await db.prepare("CREATE TABLE children(id INTEGER REFERENCES items(id) DEFERRABLE INITIALLY DEFERRED)").run();
  const child = db.prepare("INSERT INTO children VALUES (?)");
  const parent = db.prepare("INSERT INTO items VALUES (?)");
  await assert.rejects(db.batch([child.bind(1), parent.bind(2)]), /FOREIGN KEY/);
  await db.batch([child.bind(2), parent.bind(2)]);
  const children = await db.prepare("SELECT id FROM children").all();
  assert.deepEqual(children.results.map(row => row.id), [2]);
});

test("adapter rolls back a partially executed batch on either injected fault", async t => {
  const { db, insert, values } = fixture(t);
  db.faults.failAtBatchIndex(1);
  await assert.rejects(db.batch([insert.bind(1), insert.bind(2)]), /batch failure/);
  assert.deepEqual(values(), []);
  db.faults.beforeSql = "UPDATE items";
  const update = db.prepare("UPDATE items SET id = 2");
  await assert.rejects(db.batch([insert.bind(1), update]), /statement failure/);
  assert.deepEqual(values(), []);
  await db.batch([insert.bind(1), update]);
  assert.deepEqual(values(), [2]);
});

test("adapter distinguishes a lost single response from a lost batch response", async t => {
  const { db, insert, values } = fixture(t);
  db.faults.loseNextCommit = "run";
  await db.batch([insert.bind(1)]);
  await assert.rejects(insert.bind(2).run(), /after D1 run commit/);
  db.faults.loseNextCommit = "batch";
  await insert.bind(3).run();
  await assert.rejects(db.batch([insert.bind(4), insert.bind(5)]), /after D1 batch commit/);
  await db.batch([insert.bind(6)]);
  assert.deepEqual(values(), [1, 2, 3, 4, 5, 6]);
});

test("adapter only loses the requested committed response, even across nested competing writes", async t => {
  const { db, insert, values } = fixture(t);
  const fault = db.faults.loseResponseWhen("SELECT 1 FROM items WHERE id = ?", 3);
  db.faults.interleave = { marker: "INSERT INTO items", action: () => db.batch([insert.bind(1)]) };
  await db.batch([db.prepare("SELECT 1")]);
  assert.deepEqual(values(), []);
  await assert.rejects(db.batch([insert.bind(3), insert.bind(1)]), /UNIQUE/);
  assert.deepEqual(values(), [1]);
  assert.equal(fault.hits, 0);
  await assert.rejects(db.batch([insert.bind(3)]), /ambiguous response/);
  await db.batch([insert.bind(4)]);
  assert.deepEqual(values(), [1, 3, 4]);
  assert.equal(fault.hits, 1);
});

test("adapter counts executed SQL and returned rows across first, all, run and batch", async t => {
  const { db, insert } = fixture(t);
  const read = db.prepare("SELECT * FROM items");
  assert.equal(db.metrics.statementCount, 0);
  await insert.bind(1).run();
  await read.first();
  await read.all();
  await db.batch([insert.bind(2), read]);
  assert.equal(db.metrics.statementCount, 5);
  assert.deepEqual(db.metrics.statements, [insert.sql, read.sql, read.sql, insert.sql, read.sql]);
  assert.equal(db.metrics.lastRowCount("FROM items"), 2);
  db.metrics.reset();
  assert.equal(db.metrics.statementCount, 0);
  assert.equal(db.metrics.lastRowCount("FROM items"), null);
});
