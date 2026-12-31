import assert from "node:assert/strict";
import test from "node:test";
import * as mutationsModule from "../lib/vocabulary/mutations.ts";

class CapturedStatement {
  constructor(sql, bindings = []) {
    this.sql = sql;
    this.bindings = bindings;
  }

  bind(...bindings) {
    return new CapturedStatement(this.sql, bindings);
  }

  async first() {
    return null;
  }

  async all() {
    return { results: [] };
  }
}

class CapturingDatabase {
  prepare(sql) {
    return new CapturedStatement(sql);
  }
}

test("add-entry plans expose stable receipt metadata and bound D1 statements", async () => {
  assert.equal(typeof mutationsModule.createVocabularyMutationPlanner, "function");
  const planner = mutationsModule.createVocabularyMutationPlanner(
    new CapturingDatabase(),
    {
      createId: (kind) => `${kind}-fixed`,
      now: () => "2026-08-29T12:00:00.000Z",
    },
  );

  const plan = await planner.planAddEntry("user-a", {
    text: "  Break   Even  ",
    translation: "  Окупаться  ",
    context: "A startup breaks even.",
  });

  assert.deepEqual({
    operation: plan.operation,
    targetKey: plan.targetKey,
    canonicalArgs: plan.canonicalArgs,
    canonicalResult: plan.canonicalResult,
    entityType: plan.entityType,
    entityId: plan.entityId,
  }, {
    operation: "vocabulary.add-entry/v1",
    targetKey: "break even",
    canonicalArgs: {
      text: "Break Even",
      translation: "Окупаться",
      context: "A startup breaks even.",
    },
    canonicalResult: {
      ok: true,
      saved: true,
      text: "Break Even",
    },
    entityType: "phrase",
    entityId: null,
  });
  assert.ok(plan.statements.length >= 2);
  assert.ok(plan.statements.every((statement) => statement instanceof CapturedStatement));
  assert.equal(typeof plan.receiptGuard?.sql, "string");
  assert.ok(Array.isArray(plan.receiptGuard?.bindings));

  const sql = [
    ...plan.statements.map((statement) => statement.sql),
    plan.receiptGuard.sql,
  ].join("\n");
  assert.doesNotMatch(sql, /Break\s+Even|Окупаться|startup/u);
});

test("add-entry receipt keys match SQLite NOCASE instead of folding Unicode", async () => {
  const planner = mutationsModule.createVocabularyMutationPlanner(
    new CapturingDatabase(),
    {
      createId: (kind) => `${kind}-fixed`,
      now: () => "2026-08-29T12:00:00.000Z",
    },
  );

  const plan = await planner.planAddEntry("user-a", { text: "ÄRGER" });

  assert.equal(plan.targetKey, "Ärger");

  const compatibility = await planner.planAddEntry("user-a", {
    text: "Ｐｏｌｉｓｈ",
  });
  assert.equal(compatibility.targetKey, "Ｐｏｌｉｓｈ");
  assert.equal(compatibility.canonicalArgs.text, "Ｐｏｌｉｓｈ");
});
