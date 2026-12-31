import assert from "node:assert/strict";

// Shared by the Node SQLite adapter and the Worker binding. Each case owns its tables.
export const d1Contract: Record<string, (db: D1Database) => Promise<void>> = {
  async "binds numbered and anonymous parameters without mutating an earlier statement"(db) {
    const statement = db.prepare("WITH data AS (SELECT ?2 AS id, ?1 AS label) SELECT id, label, ?1 AS copy FROM data");
    const first = statement.bind("one", 1);
    const second = statement.bind("two", 2);
    assert.equal(await first.first("copy"), "one");
    assert.deepEqual({ ...await second.first() }, { id: 2, label: "two", copy: "two" });
    assert.equal(await db.prepare("SELECT ? + ? AS n").bind(2, 4).first("n"), 6);
    assert.equal(await db.prepare("SELECT ? AS value").bind(null).first("value"), null);
    assert.equal(await db.prepare("SELECT 1 WHERE 0").first(), null);
    await assert.rejects(db.prepare("SELECT 1 AS id").first("absent"));
  },

  async "returns rows and change counts for CTE writes, RETURNING and reads"(db) {
    await db.prepare("CREATE TABLE cte_items(id INTEGER PRIMARY KEY, label TEXT)").run();
    const write = await db.prepare(`
      WITH names AS (SELECT ? AS name UNION ALL SELECT ?)
      INSERT INTO cte_items(label) SELECT name FROM names
    `).bind("left", "right").run();
    assert.equal(write.meta.changes, 2);
    assert.deepEqual(write.results, []);
    const changed = await db.prepare("UPDATE cte_items SET label = ? WHERE id = ? RETURNING id, label")
      .bind("edited", 1).all();
    assert.deepEqual(changed.results.map(row => ({ ...row })), [{ id: 1, label: "edited" }]);
    assert.equal(changed.meta.changes, 1);
    const read = await db.prepare("/* not a write */ SELECT label FROM cte_items ORDER BY id").all<{ label: string }>();
    assert.deepEqual(read.results.map(row => row.label), ["edited", "right"]);
    assert.equal(read.meta.changes, 0);
    assert.equal(await db.prepare("DELETE FROM cte_items WHERE id = ? RETURNING label").bind(1).first("label"), "edited");
  },

  async "executes batches in order and preserves changes() guards across reads"(db) {
    await db.prepare("CREATE TABLE guarded(id INTEGER PRIMARY KEY, value TEXT)").run();
    const rows = await db.batch<{ n?: number; value?: string }>([
      db.prepare("INSERT INTO guarded VALUES (?, ?)").bind(1, "initial"),
      db.prepare("SELECT changes() AS n"),
      db.prepare("UPDATE guarded SET value = ? WHERE changes() = 1 RETURNING value").bind("saved"),
      db.prepare("UPDATE guarded SET value = 'lost' WHERE id = 2"),
      db.prepare("DELETE FROM guarded WHERE changes() = 1"),
    ]);
    assert.ok(rows.every(row => row.success));
    assert.deepEqual(rows.map(row => row.meta.changes), [1, 0, 1, 0, 0]);
    assert.equal(rows[1].results[0].n, 1);
    assert.equal(rows[2].results[0].value, "saved");
    assert.equal(await db.prepare("SELECT value FROM guarded").first("value"), "saved");
  },

  async "rolls back earlier writes on a constraint failure and accepts a subsequent batch"(db) {
    await db.prepare("CREATE TABLE unique_items(id INTEGER PRIMARY KEY)").run();
    const insert = db.prepare("INSERT INTO unique_items VALUES (?)");
    await assert.rejects(db.batch([insert.bind(1), insert.bind(1), insert.bind(2)]));
    assert.equal(await db.prepare("SELECT COUNT(*) AS n FROM unique_items").first("n"), 0);
    await db.batch([insert.bind(2), insert.bind(1)]);
    assert.equal(await db.prepare("SELECT COUNT(*) AS n FROM unique_items").first("n"), 2);
  },

  async "enforces foreign keys and reports cascade changes separately from SQL changes()"(db) {
    await db.batch([
      db.prepare("CREATE TABLE parent_items(id INTEGER PRIMARY KEY)"),
      db.prepare("CREATE TABLE child_items(parent INTEGER REFERENCES parent_items(id) ON DELETE CASCADE)"),
    ]);
    await assert.rejects(db.prepare("INSERT INTO child_items VALUES (99)").run());
    const [, , removed, counts] = await db.batch<{ direct: number; remaining: number }>([
      db.prepare("INSERT INTO parent_items VALUES (1)"),
      db.prepare("INSERT INTO child_items VALUES (1), (1)"),
      db.prepare("DELETE FROM parent_items WHERE id = 1"),
      db.prepare("SELECT changes() AS direct, COUNT(*) AS remaining FROM child_items"),
    ]);
    assert.equal(removed.meta.changes, 3);
    assert.deepEqual({ ...counts.results[0] }, { direct: 1, remaining: 0 });
  },
};
