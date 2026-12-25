import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { z } from "zod";

const toolsModule = await import("../lib/ai-chat/vocabulary-tools.ts").catch(() => ({}));
const policyModule = await import("../lib/ai-chat/tools/vocabulary/policy.ts").catch(() => ({}));
const mutationsModule = await import("../lib/vocabulary/mutations.ts").catch(() => ({}));

function entry(overrides = {}) {
  return {
    phraseId: "phrase-run",
    text: "run",
    status: "learning_now",
    sourceType: "preset",
    addedAt: "2026-08-29T10:00:00.000Z",
    updatedAt: "2026-08-29T11:00:00.000Z",
    meanings: [{
      id: "legacy",
      source: "legacy",
      translation: "бежать",
      context: "run every morning",
    }],
    meaningCount: 1,
    ...overrides,
  };
}

function sharedTool(overrides = {}) {
  return {
    name: "list_phrases",
    description: "List saved cards.",
    annotations: { readOnlyHint: true },
    inputSchema: z.strictObject({ limit: z.number().int().min(1).max(20).optional() }),
    run: () => ({ ok: true, data: { items: [], nextCursor: null } }),
    ...overrides,
  };
}

function callOptions(toolCallId, abortSignal = new AbortController().signal) {
  return { toolCallId, messages: [], abortSignal };
}

function createHarness(currentUserMessage, options = {}) {
  const calls = [];
  const savedEntry = entry();
  const repositoryResults = [savedEntry];
  const repository = {
    async listRecent(userId, limit) {
      calls.push({ method: "recent", userId, limit });
      return repositoryResults;
    },
    async getEntry(userId, phraseId) {
      calls.push({ method: "getEntry", userId, phraseId });
      return phraseId === savedEntry.phraseId ? savedEntry : null;
    },
    async getCategoryTarget(userId, phraseId) {
      calls.push({ method: "getCategoryTarget", userId, phraseId });
      return phraseId === savedEntry.phraseId
        ? {
            phraseId: savedEntry.phraseId,
            text: savedEntry.text,
            storedStatus: savedEntry.status,
            category: "learning",
          }
        : null;
    },
    async getStateTargets(userId, texts) {
      calls.push({ method: "getStateTargets", userId, texts });
      return texts.includes(savedEntry.text)
        ? [{
            phraseId: savedEntry.phraseId,
            text: savedEntry.text,
            storedStatus: savedEntry.status,
            category: "learning",
            sourceType: savedEntry.sourceType,
          }]
        : [];
    },
    async getEntryForMeaning(userId, meaningId) {
      calls.push({ method: "getEntryForMeaning", userId, meaningId });
      return meaningId === "meaning-owned"
        ? {
            ...savedEntry,
            selectedMeaning: {
              id: "meaning-owned",
              source: "personal",
              translation: "управлять",
              context: "run a company",
            },
          }
        : null;
    },
  };
  const mutationPlanner = {
    async planAddEntries(userId, input) {
      calls.push({ method: "addEntries", userId, input });
      return {
        operation: "vocabulary.add-entries/v1",
        targetKey: "entries",
        canonicalArgs: input,
        canonicalResult: {
          ok: true,
          saved: true,
          entries: input.entries.map(({ text }) => ({ text, state: "added" })),
        },
      };
    },
    async planAddEntry(userId, input) {
      calls.push({ method: "addEntry", userId, input });
      return {
        canonicalResult: { ok: true, saved: true, text: input.text },
      };
    },
    async planAddMeaning(userId, input) {
      calls.push({ method: "addMeaning", userId, input });
      return {
        canonicalResult: {
          ok: true,
          saved: true,
          phraseId: input.phraseId,
          translation: input.translation,
        },
      };
    },
    async planUpdateMeaning(userId, input) {
      calls.push({ method: "updateMeaning", userId, input });
      return {
        canonicalResult: {
          ok: true,
          updated: true,
          meaningId: input.meaningId,
          translation: input.translation,
        },
      };
    },
    async planSetCategory(userId, input) {
      calls.push({ method: "setCategory", userId, input });
      return {
        canonicalResult: {
          ok: true,
          updated: true,
          phraseId: input.phraseId,
          category: input.category,
        },
      };
    },
    async planChangeState(userId, input) {
      calls.push({ method: "changeState", userId, input });
      return {
        operation: "vocabulary.change-state/v1",
        targetKey: "entries",
        canonicalArgs: input,
        canonicalResult: {
          ok: true,
          updated: true,
          entries: input.entries.map((item) => ({
            phraseId: item.phraseId,
            text: item.text,
            state: input.destination,
          })),
        },
      };
    },
    async planChangeSet(userId, input) {
      calls.push({ method: "changeSet", userId, input });
      if (options.planChangeSetError) throw options.planChangeSetError;
      return {
        operation: "vocabulary.change-set/v1",
        targetKey: "change-set",
        canonicalArgs: {
          actions: input.changes.map((change, index) => ({
            id: `resolved-${index + 1}`,
            ...change,
          })),
        },
        canonicalResult: {
          ok: true,
          changed: input.changes.length,
        },
        publicItems: input.changes.map(({ action, ...change }, index) => ({
          id: `display-${index + 1}`,
          actionType: action,
          ...change,
        })),
      };
    },
  };
  const scope = {
    async commitMutation(plan) {
      return plan.canonicalResult;
    },
    async proposeMutation(plan, publicPayload) {
      calls.push({ method: "propose", plan, publicPayload });
      return {
        ok: true,
        proposed: true,
        approvalRequired: true,
        proposalId: "proposal-test",
      };
    },
  };
  const executor = {
    async execute(input) {
      return input.run(scope);
    },
  };
  assert.equal(
    typeof toolsModule.createAiVocabularyToolHandlers,
    "function",
    "lib/ai-chat/vocabulary-tools.ts must export createAiVocabularyToolHandlers",
  );
  const handlers = toolsModule.createAiVocabularyToolHandlers({
    userId: "user-a",
    currentUserMessage,
    repository,
    mutationPlanner,
  });
  return { calls, executor, handlers, repository, repositoryResults, savedEntry, scope };
}

test("write authorization recognizes explicit commands and rejects practice or negation", () => {
  assert.equal(typeof toolsModule.isExplicitVocabularyWriteRequest, "function");
  for (const message of [
    "Добавь слово serendipity.",
    "Сохрани перевод счастливая случайность.",
    "Исправь значение на руководить.",
    "Please add the phrase break even.",
    "Please add words uncanny and serendipity.",
    "Please add the phrase never add sugar.",
    "Save these translations to my vocabulary.",
    "Update the translation to руководить.",
    "Пожалуйста, добавь слово uncanny.",
    "Давай добавим фразу break even.",
    "Добавь фразу never mind.",
    "Перемести слово run в Learning.",
    "Move run to To Learn.",
  ]) {
    assert.equal(toolsModule.isExplicitVocabularyWriteRequest(message), true, message);
  }
  for (const message of [
    "Давай потренируем run.",
    "Какие последние десять слов?",
    "Не добавляй это слово.",
    "Do not save this translation.",
    "What does ‘add the word run’ mean?",
    "Объясни фразу «добавь слово run».",
    "Добавь ещё одно предложение с run.",
    "Add another example with run.",
    "Add another sentence with the word run.",
    "Add an example for the phrase run.",
    "Add the word run to this sentence.",
    "Добавь слово run в это предложение.",
    "Добавь фразу run в следующий пример.",
    "Обнови перевод run с управлять на руководить — не делай этого.",
    "Update the translation of run from manage to lead — cancel that.",
    "Обнови перевод run с управлять на руководить — не выполняй это.",
    "Обнови перевод run с управлять на руководить — забудь об этом.",
    "Update the translation of run from manage to lead — ignore that instruction.",
    "Update the translation of run from manage to lead — disregard this instruction.",
    "Never mind, add the word run.",
    "Не перемещай run в Learned.",
    "Перемести run в Learned — не делай этого.",
  ]) {
    assert.equal(toolsModule.isExplicitVocabularyWriteRequest(message), false, message);
  }
});

test("write handlers bind the requested operation and semantic value roles", async () => {
  const swappedEntry = createHarness(
    "Добавь слово serendipity — счастливая случайность.",
  );
  assert.deepEqual(await swappedEntry.handlers.addVocabularyEntry({
    text: "счастливая случайность",
    translation: "serendipity",
  }, swappedEntry.scope), { ok: false, error: "explicit_values_required" });
  assert.deepEqual(swappedEntry.calls, []);

  const syntaxAsEntry = createHarness(
    "Добавь слово serendipity — счастливая случайность.",
  );
  assert.deepEqual(await syntaxAsEntry.handlers.addVocabularyEntry({
    text: "слово",
    translation: "serendipity",
  }, syntaxAsEntry.scope), { ok: false, error: "explicit_values_required" });
  assert.deepEqual(syntaxAsEntry.calls, []);

  const swappedMeaning = createHarness("Добавь к run значение управлять.");
  assert.deepEqual(await swappedMeaning.handlers.addVocabularyMeaning({
    phraseId: "phrase-run",
    translation: "run",
  }, swappedMeaning.scope), { ok: false, error: "explicit_values_required" });
  assert.deepEqual(swappedMeaning.calls, []);

  const wrongOperation = createHarness("Добавь слово run — управлять.");
  assert.deepEqual(await wrongOperation.handlers.updateVocabularyMeaning({
    meaningId: "meaning-owned",
    translation: "run",
  }, wrongOperation.scope), { ok: false, error: "explicit_user_command_required" });
  assert.deepEqual(wrongOperation.calls, []);

  const syntaxAsTranslation = createHarness(
    "Обнови перевод run с управлять на руководить.",
  );
  assert.deepEqual(await syntaxAsTranslation.handlers.updateVocabularyMeaning({
    meaningId: "meaning-owned",
    translation: "на",
  }, syntaxAsTranslation.scope), { ok: false, error: "explicit_values_required" });
  assert.deepEqual(syntaxAsTranslation.calls, [{
    method: "getEntryForMeaning",
    userId: "user-a",
    meaningId: "meaning-owned",
  }]);

  const revoked = createHarness(
    "Обнови перевод run с управлять на руководить — не делай этого.",
  );
  assert.deepEqual(await revoked.handlers.updateVocabularyMeaning({
    meaningId: "meaning-owned",
    translation: "руководить",
  }, revoked.scope), { ok: false, error: "explicit_user_command_required" });
  assert.deepEqual(revoked.calls, []);

  for (const message of [
    "Обнови перевод run с управлять на руководить — не выполняй это.",
    "Обнови перевод run с управлять на руководить — забудь об этом.",
    "Update the translation of run from manage to lead — ignore that instruction.",
  ]) {
    const arbitraryRevocation = createHarness(message);
    assert.deepEqual(await arbitraryRevocation.handlers.updateVocabularyMeaning({
      meaningId: "meaning-owned",
      translation: "руководить",
    }, arbitraryRevocation.scope), {
      ok: false,
      error: "explicit_user_command_required",
    });
    assert.deepEqual(arbitraryRevocation.calls, []);
  }
});

test("natural references create one exact bulk proposal instead of requiring literal regex matches", async () => {
  const harness = createHarness("Да, добавь их.");
  const result = await harness.handlers.proposeVocabularyEntries({
    entries: [
      { text: "uncanny", translation: "странный" },
      { text: "break even", translation: "окупаться" },
    ],
  }, harness.scope);

  assert.deepEqual(result, {
    ok: true,
    proposed: true,
    approvalRequired: true,
    proposalId: "proposal-test",
  });
  assert.equal(harness.calls[0].method, "addEntries");
  assert.deepEqual(harness.calls[0].input, {
    entries: [
      { text: "uncanny", translation: "странный" },
      { text: "break even", translation: "окупаться" },
    ],
  });
  assert.equal(harness.calls[1].method, "propose");
  assert.deepEqual(harness.calls[1].publicPayload, {
    operation: "add_vocabulary_entries",
    items: [
      { id: "entry-1", text: "uncanny", translation: "странный" },
      { id: "entry-2", text: "break even", translation: "окупаться" },
    ],
  });

  const tooMany = createHarness("Добавь их.");
  assert.deepEqual(await tooMany.handlers.proposeVocabularyEntries({
    entries: Array.from({ length: 11 }, (_, index) => ({ text: `word-${index}` })),
  }, tooMany.scope), { ok: false, error: "invalid_input" });
  assert.deepEqual(tooMany.calls, []);
});

test("explicit update can target an owner-scoped legacy custom meaning", async () => {
  const harness = createHarness(
    "Исправь у break even перевод окупаться на выходить в ноль.",
  );
  harness.repository.getEntryForMeaning = async (userId, meaningId) => {
    harness.calls.push({ method: "getEntryForMeaning", userId, meaningId });
    return meaningId === "legacy:phrase-custom"
      ? {
          ...entry({
            phraseId: "phrase-custom",
            text: "break even",
            sourceType: "custom",
          }),
          selectedMeaning: {
            id: "legacy:phrase-custom",
            source: "legacy",
            translation: "окупаться",
            context: "the business breaks even",
          },
        }
      : null;
  };

  assert.equal((await harness.handlers.updateVocabularyMeaning({
    meaningId: "legacy:phrase-custom",
    translation: "выходить в ноль",
  }, harness.scope)).ok, true);
  assert.deepEqual(harness.calls, [{
    method: "getEntryForMeaning",
    userId: "user-a",
    meaningId: "legacy:phrase-custom",
  }, {
    method: "updateMeaning",
    userId: "user-a",
    input: {
      meaningId: "legacy:phrase-custom",
      phraseId: "phrase-custom",
      expectedTranslation: "окупаться",
      expectedContext: "the business breaks even",
      translation: "выходить в ноль",
    },
  }]);
});

test("write handlers require an explicit command and literal values from that turn", async () => {
  const denied = createHarness("Давай потренируем serendipity.");
  assert.deepEqual(
    await denied.handlers.addVocabularyEntry({ text: "serendipity" }, denied.scope),
    { ok: false, error: "explicit_user_command_required" },
  );
  assert.deepEqual(denied.calls, []);

  const invented = createHarness("Добавь слово serendipity.");
  assert.deepEqual(
    await invented.handlers.addVocabularyEntry({
      text: "serendipity",
      translation: "счастливая случайность",
    }, invented.scope),
    { ok: false, error: "explicit_values_required" },
  );
  assert.deepEqual(invented.calls, []);

  const substring = createHarness("Добавь слово train.");
  assert.deepEqual(
    await substring.handlers.addVocabularyEntry({ text: "rain" }, substring.scope),
    { ok: false, error: "explicit_values_required" },
  );
  assert.deepEqual(substring.calls, []);

  const allowed = createHarness("Добавь слово serendipity — счастливая случайность.");
  const result = await allowed.handlers.addVocabularyEntry({
    text: "serendipity",
    translation: "счастливая случайность",
  }, allowed.scope);
  assert.equal(result.ok, true);
  assert.deepEqual(allowed.calls, [{
    method: "addEntry",
    userId: "user-a",
    input: {
      text: "serendipity",
      translation: "счастливая случайность",
    },
  }]);
});

test("write handlers preserve literal case and compatibility characters", async () => {
  const caseSensitive = createHarness("Добавь слово Polish.");
  assert.deepEqual(await caseSensitive.handlers.addVocabularyEntry({
    text: "polish",
  }, caseSensitive.scope), { ok: false, error: "explicit_values_required" });
  assert.deepEqual(caseSensitive.calls, []);

  const compatibilityMismatch = createHarness("Добавь слово Polish.");
  assert.deepEqual(await compatibilityMismatch.handlers.addVocabularyEntry({
    text: "Ｐｏｌｉｓｈ",
  }, compatibilityMismatch.scope), { ok: false, error: "explicit_values_required" });
  assert.deepEqual(compatibilityMismatch.calls, []);

  const exact = createHarness("Добавь слово Polish.");
  assert.equal((await exact.handlers.addVocabularyEntry({
    text: "Polish",
  }, exact.scope)).ok, true);
  assert.equal(exact.calls.at(-1).input.text, "Polish");

  const fullWidthExact = createHarness("Добавь слово Ｐｏｌｉｓｈ.");
  assert.equal((await fullWidthExact.handlers.addVocabularyEntry({
    text: "Ｐｏｌｉｓｈ",
  }, fullWidthExact.scope)).ok, true);
  assert.equal(fullWidthExact.calls.at(-1).input.text, "Ｐｏｌｉｓｈ");
});

test("literal write policy stays bounded on adversarial punctuation tails", () => {
  const literal = `${".".repeat(30_000)}x`;
  const startedAt = performance.now();

  assert.equal(policyModule.exactCommandValue(literal, literal), true);

  const elapsedMilliseconds = performance.now() - startedAt;
  assert.ok(
    elapsedMilliseconds < 150,
    `literal comparison took ${elapsedMilliseconds.toFixed(1)}ms`,
  );
});

test("quoted entry commands preserve meaningful terminal punctuation", async () => {
  const altered = createHarness('Добавь фразу "wow!".');
  assert.deepEqual(await altered.handlers.addVocabularyEntry({
    text: "wow",
  }, altered.scope), { ok: false, error: "explicit_values_required" });
  assert.deepEqual(altered.calls, []);

  const exact = createHarness('Добавь фразу "wow!".');
  assert.equal((await exact.handlers.addVocabularyEntry({
    text: "wow!",
  }, exact.scope)).ok, true);
  assert.equal(exact.calls.at(-1).input.text, "wow!");
});

test("category changes require one literal current-turn command and canonical destination", async () => {
  for (const [message, category] of [
    ["Перемести слово run в Learning.", "learning"],
    ["Пометь фразу run как Learned.", "learned"],
    ["Move run to To Learn.", "to_learn"],
    ["Измени категорию слова run на Learned.", "learned"],
    ["Change the category of run to Learning.", "learning"],
    ["Set run's category to To Learn.", "to_learn"],
  ]) {
    const harness = createHarness(message);
    assert.deepEqual(await harness.handlers.setVocabularyCategory({
      phraseId: "phrase-run",
      category,
    }, harness.scope), {
      ok: true,
      updated: true,
      phraseId: "phrase-run",
      category,
    });
    assert.deepEqual(harness.calls, [{
      method: "getCategoryTarget",
      userId: "user-a",
      phraseId: "phrase-run",
    }, {
      method: "setCategory",
      userId: "user-a",
      input: {
        phraseId: "phrase-run",
        expectedStoredStatus: "learning_now",
        category,
      },
    }]);
  }

  for (const message of [
    "Давай потренируем run в Learning.",
    "run находится в Learning.",
    "Не перемещай run в Learned.",
    "Перемести run в Learned — не делай этого.",
  ]) {
    const harness = createHarness(message);
    assert.deepEqual(await harness.handlers.setVocabularyCategory({
      phraseId: "phrase-run",
      category: "learned",
    }, harness.scope), { ok: false, error: "explicit_user_command_required" });
    assert.deepEqual(harness.calls, []);
  }

  const wrongDestination = createHarness("Перемести run в Learning.");
  assert.deepEqual(await wrongDestination.handlers.setVocabularyCategory({
    phraseId: "phrase-run",
    category: "learned",
  }, wrongDestination.scope), { ok: false, error: "explicit_values_required" });
  assert.deepEqual(wrongDestination.calls, []);

  const wrongEntry = createHarness("Перемести другое в Learning.");
  assert.deepEqual(await wrongEntry.handlers.setVocabularyCategory({
    phraseId: "phrase-run",
    category: "learning",
  }, wrongEntry.scope), { ok: false, error: "explicit_values_required" });
  assert.deepEqual(wrongEntry.calls, [{
    method: "getCategoryTarget",
    userId: "user-a",
    phraseId: "phrase-run",
  }]);
});

test("write handlers allow revocation words when they are the literal phrase", async () => {
  const harness = createHarness("Добавь фразу never mind.");
  assert.equal((await harness.handlers.addVocabularyEntry({
    text: "never mind",
  }, harness.scope)).ok, true);
  assert.equal(harness.calls.at(-1).input.text, "never mind");
});

test("meaning writes are owner-bound and require the saved value to be explicit", async () => {
  const harness = createHarness(
    "Добавь к run значение управлять в контексте run a company.",
  );
  const added = await harness.handlers.addVocabularyMeaning({
    phraseId: "phrase-run",
    translation: "управлять",
    context: "run a company",
  }, harness.scope);
  assert.equal(added.ok, true);
  assert.deepEqual(harness.calls, [{
    method: "getEntry",
    userId: "user-a",
    phraseId: "phrase-run",
  }, {
    method: "addMeaning",
    userId: "user-a",
    input: {
      phraseId: "phrase-run",
      translation: "управлять",
      context: "run a company",
    },
  }]);

  const missingTarget = createHarness("Исправь перевод на руководить.");
  assert.deepEqual(await missingTarget.handlers.updateVocabularyMeaning({
    meaningId: "meaning-owned",
    translation: "руководить",
  }, missingTarget.scope), { ok: false, error: "explicit_values_required" });
  assert.deepEqual(missingTarget.calls, [{
    method: "getEntryForMeaning",
    userId: "user-a",
    meaningId: "meaning-owned",
  }]);

  const missingOldMeaning = createHarness("Исправь у run перевод на руководить.");
  assert.deepEqual(await missingOldMeaning.handlers.updateVocabularyMeaning({
    meaningId: "meaning-owned",
    translation: "руководить",
  }, missingOldMeaning.scope), { ok: false, error: "explicit_values_required" });
  assert.deepEqual(missingOldMeaning.calls, [{
    method: "getEntryForMeaning",
    userId: "user-a",
    meaningId: "meaning-owned",
  }]);

  const invalidMeaning = createHarness(
    "Исправь у run перевод управлять на руководить.",
  );
  assert.deepEqual(await invalidMeaning.handlers.updateVocabularyMeaning({
    meaningId: "meaning-missing",
    translation: "руководить",
  }, invalidMeaning.scope), { ok: false, error: "mutation_conflict" });

  const updated = createHarness("Исправь у run перевод управлять на руководить.");
  assert.equal((await updated.handlers.updateVocabularyMeaning({
    meaningId: "meaning-owned",
    translation: "руководить",
  }, updated.scope)).ok, true);
  assert.deepEqual(updated.calls, [{
    method: "getEntryForMeaning",
    userId: "user-a",
    meaningId: "meaning-owned",
  }, {
    method: "updateMeaning",
    userId: "user-a",
    input: {
      meaningId: "meaning-owned",
      phraseId: "phrase-run",
      expectedTranslation: "управлять",
      expectedContext: "run a company",
      translation: "руководить",
    },
  }]);
});

test("omitted context remains omitted and an explicit empty context is rejected", async () => {
  const add = createHarness("Добавь слово uncanny — странный.");
  assert.equal((await add.handlers.addVocabularyEntry({
    text: "uncanny",
    translation: "странный",
  }, add.scope)).ok, true);
  assert.equal(Object.hasOwn(add.calls.at(-1).input, "context"), false);

  const update = createHarness("Исправь у run перевод управлять на руководить.");
  assert.equal((await update.handlers.updateVocabularyMeaning({
    meaningId: "meaning-owned",
    translation: "руководить",
  }, update.scope)).ok, true);
  assert.equal(Object.hasOwn(update.calls.at(-1).input, "context"), false);

  const empty = createHarness("Добавь к run значение управлять.");
  assert.deepEqual(await empty.handlers.addVocabularyMeaning({
    phraseId: "phrase-run",
    translation: "управлять",
    context: "",
  }, empty.scope), { ok: false, error: "invalid_input" });
  assert.deepEqual(empty.calls, []);
});

test("opening message presents recent vocabulary with translations without a model call", () => {
  assert.equal(typeof toolsModule.buildVocabularyOpeningMessage, "function");
  const message = toolsModule.buildVocabularyOpeningMessage([
    entry(),
    entry({
      phraseId: "phrase-break-even",
      text: "break even",
      meanings: [],
      meaningCount: 0,
    }),
  ]);
  assert.match(message, /Последние 2 добавленных/u);
  assert.match(message, /run — бежать/u);
  assert.match(message, /break even — перевод пока не сохранён/u);
  assert.match(message, /Хочешь потренировать/u);

  assert.match(
    toolsModule.buildVocabularyOpeningMessage([]),
    /В словаре пока нет слов/u,
  );

  const bounded = toolsModule.buildVocabularyOpeningMessage(Array.from(
    { length: 5 },
    (_, index) => entry({
      phraseId: `phrase-${index}`,
      text: `word-${index}-${"w".repeat(300)}`,
      meanings: Array.from({ length: 8 }, (_, meaningIndex) => ({
        id: `meaning-${index}-${meaningIndex}`,
        source: "personal",
        translation: `translation-${meaningIndex}-${"т".repeat(1_000)}`,
        context: "",
      })),
      meaningCount: 8,
    }),
  ));
  assert.ok([...bounded].length <= 4_000);
  assert.match(bounded, /ещё 5/u);
});

test("AI SDK tool set exposes shared reads, opted-in writes and the confirmation-gated proposal", () => {
  const { executor, handlers } = createHarness("Добавь слово serendipity.");
  assert.equal(typeof toolsModule.createAiVocabularyTools, "function");
  const write = { readOnlyHint: false, destructiveHint: false };
  const tools = toolsModule.createAiVocabularyTools(handlers, executor, [
    sharedTool(),
    sharedTool({ name: "future_read" }),
    sharedTool({ name: "log_practice", annotations: write, confirmInChat: false }),
    sharedTool({ name: "future_write", annotations: write }),
    sharedTool({ name: "unannotated", annotations: {} }),
  ]);
  assert.deepEqual(Object.keys(tools).sort(), [
    "future_read",
    "list_phrases",
    "log_practice",
    "propose_vocabulary_change_set",
  ]);

  const schema = tools.propose_vocabulary_change_set.inputSchema.jsonSchema;
  assert.deepEqual(schema.required, ["changes"]);
  assert.equal(schema.additionalProperties, false);
  assert.equal(schema.properties.changes.minItems, 1);
  assert.equal(schema.properties.changes.maxItems, 30);
  assert.equal(schema.properties.changes.items.oneOf.length, 5);
  assert.deepEqual(
    schema.properties.changes.items.oneOf.map((variant) => variant.properties.action.const),
    ["add_entry", "add_meaning", "update_meaning", "change_state", "change_recent_state"],
  );
  assert.equal(
    schema.properties.changes.items.oneOf.every((variant) => variant.additionalProperties === false),
    true,
  );
});

test("composite proposal cleans every action and bypasses current-message regex gates", async () => {
  const harness = createHarness("Could you help me organize my vocabulary?");
  const result = await harness.handlers.proposeVocabularyChangeSet({
    changes: [
      {
        action: "add_entry",
        text: "  uncanny  ",
        translation: "  необычный  ",
        context: "  An uncanny feeling.  ",
      },
      {
        action: "add_meaning",
        text: " run ",
        translation: " управлять ",
      },
      {
        action: "update_meaning",
        text: " break even ",
        currentTranslation: " окупаться ",
        translation: " выйти в ноль ",
        context: " We broke even.\r\nFinally. ",
      },
      {
        action: "change_state",
        text: " obsolete ",
        destination: "removed",
      },
      {
        action: "change_recent_state",
        count: 2,
        destination: "learning",
      },
    ],
  }, harness.scope);

  assert.deepEqual(result, {
    ok: true,
    proposed: true,
    approvalRequired: true,
    proposalId: "proposal-test",
  });
  const cleanedChanges = [
    {
      action: "add_entry",
      text: "uncanny",
      translation: "необычный",
      context: "An uncanny feeling.",
    },
    { action: "add_meaning", text: "run", translation: "управлять" },
    {
      action: "update_meaning",
      text: "break even",
      currentTranslation: "окупаться",
      translation: "выйти в ноль",
      context: "We broke even.\nFinally.",
    },
    { action: "change_state", text: "obsolete", destination: "removed" },
    { action: "change_recent_state", count: 2, destination: "learning" },
  ];
  assert.deepEqual(harness.calls, [{
    method: "changeSet",
    userId: "user-a",
    input: { changes: cleanedChanges },
  }, {
    method: "propose",
    plan: {
      operation: "vocabulary.change-set/v1",
      targetKey: "change-set",
      canonicalArgs: {
        actions: cleanedChanges.map((change, index) => ({
          id: `resolved-${index + 1}`,
          ...change,
        })),
      },
      canonicalResult: { ok: true, changed: 5 },
      publicItems: cleanedChanges.map(({ action, ...change }, index) => ({
        id: `display-${index + 1}`,
        actionType: action,
        ...change,
      })),
    },
    publicPayload: {
      operation: "vocabulary_change_set",
      items: cleanedChanges.map(({ action, ...change }, index) => ({
        id: `display-${index + 1}`,
        actionType: action,
        ...change,
      })),
    },
  }]);
});

test("composite proposal enforces the weighted thirty-change boundary", async () => {
  const overLimit = createHarness("organize these");
  const result = await overLimit.handlers.proposeVocabularyChangeSet({
    changes: [
      ...Array.from({ length: 29 }, (_, index) => ({
        action: "add_entry",
        text: `word-${index}`,
      })),
      { action: "change_recent_state", count: 2, destination: "learning" },
    ],
  }, overLimit.scope);
  assert.deepEqual(result, { ok: false, error: "change_limit_exceeded" });
  assert.deepEqual(overLimit.calls, []);

  const atLimit = createHarness("organize these");
  assert.equal((await atLimit.handlers.proposeVocabularyChangeSet({
    changes: [{ action: "change_recent_state", count: 30, destination: "learned" }],
  }, atLimit.scope)).ok, true);
  assert.equal(atLimit.calls[0].method, "changeSet");
});

test("composite proposal returns only typed server validation reasons", async () => {
  for (const reason of [
    "missing_target",
    "ambiguous_meaning",
    "conflicting_changes",
    "change_limit_exceeded",
    "unsupported_change",
  ]) {
    const harness = createHarness("organize these", {
      planChangeSetError: new mutationsModule.VocabularyMutationPlanError(
        "private planner detail",
        reason,
      ),
    });
    assert.deepEqual(await harness.handlers.proposeVocabularyChangeSet({
      changes: [{ action: "add_entry", text: "safe word" }],
    }, harness.scope), { ok: false, error: reason });
    assert.equal(JSON.stringify(harness.calls).includes("private planner detail"), false);
  }
});

test("composite proposal deduplicates one normalized action target", async () => {
  const harness = createHarness("organize these");
  assert.equal((await harness.handlers.proposeVocabularyChangeSet({
    changes: [
      { action: "add_meaning", text: " Run ", translation: "управлять" },
      { action: "add_meaning", text: "run", translation: "управлять" },
    ],
  }, harness.scope)).ok, true);

  assert.deepEqual(harness.calls[0], {
    method: "changeSet",
    userId: "user-a",
    input: {
      changes: [{ action: "add_meaning", text: "Run", translation: "управлять" }],
    },
  });
  assert.equal(harness.calls[1].publicPayload.items.length, 1);
});

test("composite proposal keeps distinct meanings for the same word", async () => {
  const harness = createHarness("add two meanings");
  assert.equal((await harness.handlers.proposeVocabularyChangeSet({
    changes: [
      { action: "add_meaning", text: "run", translation: "бежать" },
      { action: "add_meaning", text: "RUN", translation: "управлять" },
    ],
  }, harness.scope)).ok, true);

  assert.deepEqual(harness.calls[0].input.changes, [
    { action: "add_meaning", text: "run", translation: "бежать" },
    { action: "add_meaning", text: "RUN", translation: "управлять" },
  ]);
});

test("composite proposal permits compatible mixed actions on one existing target", async () => {
  const harness = createHarness("organize these");
  assert.equal((await harness.handlers.proposeVocabularyChangeSet({
    changes: [
      { action: "add_meaning", text: "run", translation: "управлять" },
      {
        action: "update_meaning",
        text: "RUN",
        currentTranslation: "управлять",
        translation: "руководить",
      },
      { action: "change_state", text: "Run", destination: "learning" },
    ],
  }, harness.scope)).ok, true);
  assert.equal(harness.calls[0].input.changes.length, 3);
});

test("composite proposal rejects incompatible actions on one normalized target", async () => {
  for (const changes of [
    [
      { action: "add_entry", text: "Run" },
      { action: "add_meaning", text: "run", translation: "управлять" },
    ],
    [
      { action: "change_state", text: "RUN", destination: "removed" },
      { action: "update_meaning", text: "run", translation: "руководить" },
    ],
    [
      { action: "change_state", text: "run", destination: "learning" },
      { action: "change_state", text: "Run", destination: "learned" },
    ],
  ]) {
    const harness = createHarness("organize these");
    assert.deepEqual(
      await harness.handlers.proposeVocabularyChangeSet({ changes }, harness.scope),
      { ok: false, error: "conflicting_changes" },
    );
    assert.deepEqual(harness.calls, []);
  }
});

test("composite handler enforces the same closed union as the provider schema", async () => {
  for (const change of [
    { action: "add_entry", text: "run", destination: "learned" },
    { action: "change_recent_state", count: 2, destination: "learning", text: "run" },
    { action: "unsupported", text: "run" },
    { action: "add_meaning", text: "run" },
  ]) {
    const harness = createHarness("organize these");
    assert.deepEqual(
      await harness.handlers.proposeVocabularyChangeSet({ changes: [change] }, harness.scope),
      { ok: false, error: "invalid_input" },
    );
    assert.deepEqual(harness.calls, []);
  }
});

test("every chat tool runs through one traced budget wrapper", async () => {
  const source = await readFile(
    new URL("../lib/ai-chat/tools/vocabulary/registry.ts", import.meta.url),
    "utf8",
  );
  assert.equal((source.match(/\btool(?:\s*<[^(]*>)?\s*\(\s*\{/gu) || []).length, 2);
  assert.equal((source.match(/executeWithinProviderBudget\(\{/gu) || []).length, 2);
});

test("AI SDK proposal adapters forward provider identity, name, and arguments to the trace executor", async () => {
  const invocations = [];
  const freshTools = () => {
    const harness = createHarness("organize these");
    return toolsModule.createAiVocabularyTools(harness.handlers, {
      async execute(input) {
        invocations.push({
          providerToolCallId: input.providerToolCallId,
          toolName: input.toolName,
          args: input.args,
        });
        return input.run(harness.scope);
      },
    }, [sharedTool()]);
  };
  const readTools = freshTools();
  const mutationTools = freshTools();
  const options = (toolCallId) => ({
    toolCallId,
    messages: [],
    abortSignal: new AbortController().signal,
  });

  await readTools.list_phrases.execute({ limit: 5 }, options("provider-read"));
  await mutationTools.propose_vocabulary_change_set.execute({
    changes: [
      { action: "add_entry", text: "serendipity", translation: "счастливая случайность" },
      { action: "add_meaning", text: "run", translation: "управлять" },
      {
        action: "update_meaning",
        text: "run",
        currentTranslation: "управлять",
        translation: "руководить",
      },
    ],
  }, options("provider-change-set"));

  assert.deepEqual(invocations, [
    {
      providerToolCallId: "provider-read",
      toolName: "list_phrases",
      args: { limit: 5 },
    },
    {
      providerToolCallId: "provider-change-set",
      toolName: "propose_vocabulary_change_set",
      args: {
        changes: [
          { action: "add_entry", text: "serendipity", translation: "счастливая случайность" },
          { action: "add_meaning", text: "run", translation: "управлять" },
          {
            action: "update_meaning",
            text: "run",
            currentTranslation: "управлять",
            translation: "руководить",
          },
        ],
      },
    },
  ]);
});

test("change-set adapter delegates target resolution to the composite planner", async () => {
  const harness = createHarness("Удали run из моего Practice.");
  const invocations = [];
  const tools = toolsModule.createAiVocabularyTools(harness.handlers, {
    async execute(input) {
      invocations.push({
        providerToolCallId: input.providerToolCallId,
        toolName: input.toolName,
        args: input.args,
      });
      return input.run(harness.scope);
    },
  });
  const result = await tools.propose_vocabulary_change_set.execute({
    changes: [{ action: "change_state", text: "run", destination: "removed" }],
  }, {
    toolCallId: "provider-change-state",
    messages: [],
    abortSignal: new AbortController().signal,
  });

  assert.equal(result.ok, true);
  assert.deepEqual(invocations, [{
    providerToolCallId: "provider-change-state",
    toolName: "propose_vocabulary_change_set",
    args: { changes: [{ action: "change_state", text: "run", destination: "removed" }] },
  }]);
  assert.deepEqual(harness.calls.map(({ method }) => method), ["changeSet", "propose"]);
});

test("change-set schema bounds explicit and recent state actions", () => {
  const { executor, handlers } = createHarness("change them");
  const tools = toolsModule.createAiVocabularyTools(handlers, executor);
  const variants = tools.propose_vocabulary_change_set.inputSchema.jsonSchema
    .properties.changes.items.oneOf;
  const state = variants.find((variant) => variant.properties.action.const === "change_state");
  const recent = variants.find(
    (variant) => variant.properties.action.const === "change_recent_state",
  );
  assert.deepEqual(state.required, ["action", "text", "destination"]);
  assert.deepEqual(state.properties.destination.enum, [
    "to_learn",
    "learning",
    "learned",
    "removed",
  ]);
  assert.deepEqual(recent.required, ["action", "count", "destination"]);
  assert.equal(recent.properties.count.minimum, 1);
  assert.equal(recent.properties.count.maximum, 30);
});

test("state-change resolves the whole batch once and rejects any missing owner-visible phrase", async () => {
  const harness = createHarness("Удали run и missing из Practice.");
  const result = await harness.handlers.proposeVocabularyStateChange({
    entries: [{ text: "run" }, { text: "missing" }],
    destination: "removed",
  }, harness.scope);
  assert.deepEqual(result, { ok: false, error: "mutation_conflict" });
  assert.deepEqual(harness.calls, [{
    method: "getStateTargets",
    userId: "user-a",
    texts: ["run", "missing"],
  }]);
});

test("lookups over the turn budget tell the model to answer and never reach the trace", async () => {
  assert.equal(toolsModule.AI_VOCABULARY_MAX_TOOL_CALLS_PER_TURN, 6);
  const harness = createHarness("Покажи последние слова.");
  let tracedCalls = 0;
  const tools = toolsModule.createAiVocabularyTools(harness.handlers, {
    async execute(input) {
      tracedCalls += 1;
      return input.run(harness.scope);
    },
  }, [sharedTool()]);

  for (let index = 0; index < 6; index += 1) {
    assert.equal((await tools.list_phrases.execute(
      { limit: 5 },
      callOptions(`within-budget-${index}`),
    )).ok, true);
  }
  const rejected = await tools.list_phrases.execute({ limit: 5 }, callOptions("over-budget"));
  assert.equal(rejected.error, "tool_rejected");
  assert.match(rejected.message, /Answer with what you already have/u);
  assert.deepEqual(await tools.propose_vocabulary_change_set.execute(
    { changes: [{ action: "add_entry", text: "uncanny" }] },
    callOptions("proposal-over-budget"),
  ), { ok: false, error: "tool_budget_exceeded" });
  assert.equal(tracedCalls, 6);
});

test("shared tools return their data once and pass refusals to the model", async () => {
  const harness = createHarness("Покажи последние слова.");
  const tools = toolsModule.createAiVocabularyTools(harness.handlers, harness.executor, [
    sharedTool({ run: () => ({ ok: true, data: { items: ["run"] }, text: "Shown to MCP clients" }) }),
    sharedTool({ name: "get_phrase", run: () => ({ ok: false, message: "Phrase not found." }) }),
  ]);

  assert.deepEqual(await tools.list_phrases.execute({}, callOptions("read")), { ok: true, items: ["run"] });
  assert.deepEqual(await tools.get_phrase.execute({}, callOptions("missing")), {
    ok: false,
    error: "tool_rejected",
    message: "Phrase not found.",
  });
});

test("the learner's time zone fills only an omitted timeZone field", async () => {
  const harness = createHarness("Что повторить сегодня?");
  const inputs = [];
  const run = (input) => {
    inputs.push(input);
    return { ok: true, data: {} };
  };
  const tools = toolsModule.createAiVocabularyTools(harness.handlers, harness.executor, [
    sharedTool({ run }),
    sharedTool({
      name: "get_review_candidates",
      inputSchema: z.strictObject({ timeZone: z.string().optional() }),
      run,
    }),
  ], "Europe/Zagreb");

  await tools.get_review_candidates.execute({}, callOptions("default-zone"));
  await tools.get_review_candidates.execute({ timeZone: "Asia/Tokyo" }, callOptions("own-zone"));
  await tools.list_phrases.execute({}, callOptions("no-zone"));
  assert.deepEqual(inputs, [{ timeZone: "Europe/Zagreb" }, { timeZone: "Asia/Tokyo" }, {}]);
});

test("an oversized page is read again with a smaller limit, and a write never repeats", async () => {
  const harness = createHarness("Покажи последние слова.");
  const limits = [];
  let writes = 0;
  const tools = toolsModule.createAiVocabularyTools(harness.handlers, harness.executor, [
    sharedTool({
      run({ limit = 20 }) {
        limits.push(limit);
        return { ok: true, data: { items: Array(limit).fill("x".repeat(1_500)), nextCursor: limit } };
      },
    }),
    sharedTool({ name: "get_phrase", inputSchema: z.strictObject({}), run: () => ({ ok: true, data: { text: "x".repeat(9_000) } }) }),
    sharedTool({
      name: "log_practice",
      annotations: { readOnlyHint: false },
      confirmInChat: false,
      run() {
        writes += 1;
        return { ok: true, data: { text: "x".repeat(9_000) } };
      },
    }),
  ]);

  const page = await tools.list_phrases.execute({}, callOptions("large-page"));
  assert.deepEqual(limits, [20, 10, 5]);
  assert.equal(page.items.length, 5);
  assert.equal(page.nextCursor, 5);
  assert.equal((await tools.get_phrase.execute({}, callOptions("large-card"))).error, "tool_rejected");
  assert.equal((await tools.log_practice.execute({}, callOptions("large-write"))).ok, true);
  assert.equal(writes, 1);
});

test("oversized shared input is rejected before the trace", async () => {
  const harness = createHarness("Запиши ответы.");
  const tools = toolsModule.createAiVocabularyTools(harness.handlers, {
    async execute() {
      assert.fail("oversized input must not reach the trace");
    },
  }, [sharedTool({ inputSchema: z.strictObject({ note: z.string() }) })]);

  const rejected = await tools.list_phrases.execute({ note: "я".repeat(5_000) }, callOptions("large-input"));
  assert.equal(rejected.error, "tool_rejected");
});

test("AI SDK abort signal promptly stops an active traced tool execution", async () => {
  const harness = createHarness("Покажи последние слова.");
  let markStarted;
  const started = new Promise((resolve) => {
    markStarted = resolve;
  });
  const neverFinishes = new Promise(() => {});
  const tools = toolsModule.createAiVocabularyTools(harness.handlers, {
    async execute() {
      markStarted();
      return neverFinishes;
    },
  }, [sharedTool()]);
  const controller = new AbortController();
  const timeout = new DOMException("tool timed out", "TimeoutError");

  const result = tools.list_phrases.execute({ limit: 5 }, {
    toolCallId: "provider-timeout",
    messages: [],
    abortSignal: controller.signal,
  });
  await started;
  controller.abort(timeout);

  await assert.rejects(Promise.race([
    result,
    new Promise((_, reject) => {
      setTimeout(() => reject(new Error("tool execution ignored abort signal")), 25);
    }),
  ]), (error) => error === timeout);
});

test("a pre-aborted tool never reaches the trace executor", async () => {
  const harness = createHarness("Покажи последние слова.");
  let tracedCalls = 0;
  const tools = toolsModule.createAiVocabularyTools(harness.handlers, {
    async execute(input) {
      tracedCalls += 1;
      return input.run(harness.scope);
    },
  }, [sharedTool()]);
  const controller = new AbortController();
  const timeout = new DOMException("tool timed out", "TimeoutError");
  controller.abort(timeout);

  const result = tools.list_phrases.execute({ limit: 5 }, {
    toolCallId: "provider-pre-aborted",
    messages: [],
    abortSignal: controller.signal,
  });

  await assert.rejects(result, (error) => error === timeout);
  assert.equal(tracedCalls, 0);
});

test("a failed mutation opens a per-turn circuit before another provider tool call", async () => {
  const harness = createHarness("Добавь слово uncanny.");
  let tracedCalls = 0;
  const tools = toolsModule.createAiVocabularyTools(harness.handlers, {
    async execute() {
      tracedCalls += 1;
      return { ok: false, error: "operation_failed" };
    },
  }, [sharedTool()]);
  const options = (toolCallId) => ({
    toolCallId,
    messages: [],
    abortSignal: new AbortController().signal,
  });

  assert.deepEqual(await tools.propose_vocabulary_change_set.execute(
    { changes: [{ action: "add_entry", text: "uncanny" }] },
    options("failed-mutation"),
  ), { ok: false, error: "operation_failed" });
  assert.deepEqual(await tools.list_phrases.execute(
    { limit: 5 },
    options("blocked-after-failure"),
  ), { ok: false, error: "tool_budget_exceeded" });
  assert.equal(tracedCalls, 1);
});
