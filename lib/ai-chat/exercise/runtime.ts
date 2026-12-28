import variant from "@jitl/quickjs-singlefile-browser-release-sync";
import { newQuickJSWASMModuleFromVariant } from "quickjs-emscripten-core";
import { compileExercise } from "./markup.ts";
import { MAX_ANSWER, type ExerciseAction, type ExerciseUpdate } from "./protocol.ts";

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function checkAnswer(value: unknown) {
  if (typeof value !== "string" || value.length > MAX_ANSWER
    || /[\p{Cf}\p{Cc}]/u.test(value.replaceAll("\n", ""))) throw new Error("Invalid answer");
  return value.trim();
}

// Only string results cross the VM boundary. No object handles, bridge callbacks,
// module loader, browser APIs or queued async jobs are exposed to the guest.
async function startProgram(source: string) {
  const engine = await newQuickJSWASMModuleFromVariant(variant);
  const vm = engine.newContext();
  vm.runtime.setMemoryLimit(4 * 1024 * 1024);
  vm.runtime.setMaxStackSize(256 * 1024);
  function evaluate(code: string) {
    const deadline = performance.now() + 100;
    vm.runtime.setInterruptHandler(() => performance.now() >= deadline);
    const result = vm.evalCode(code, "exercise.js", { type: "global" });
    if (result.error) {
      result.error.dispose();
      throw new Error("Exercise script failed");
    }
    try {
      if (vm.typeof(result.value) !== "string") throw new Error("Invalid result");
      const text = vm.getString(result.value);
      if (text.length > 16_000) throw new Error("Result too large");
      return text;
    } finally {
      result.value.dispose();
    }
  }
  try {
    evaluate('"use strict";\n' + source + '\n;if(typeof act!=="function") throw 0; "ready"');
  } catch (error) {
    vm.dispose();
    throw error;
  }
  return {
    run({ id, fields }: ExerciseAction): unknown {
      const args = JSON.stringify([id, fields]);
      return JSON.parse(evaluate("JSON.stringify(act(..." + args + "))"));
    },
    dispose: () => vm.dispose(),
  };
}

function applyPatches(result: Record<string, unknown>, ids: Set<string>, update: ExerciseUpdate) {
  for (const key of ["text", "hidden", "disabled"] as const) {
    const changes = result[key];
    if (changes === undefined) continue;
    if (!record(changes)) throw new Error("Invalid patch");
    const expected = key === "text" ? "string" : "boolean";
    for (const [id, value] of Object.entries(changes)) {
      if (!ids.has(id) || typeof value !== expected) throw new Error("Invalid patch target");
    }
    Object.assign(update, { [key]: changes });
  }
}

export async function createExercise(source: string) {
  let view = compileExercise(source);
  const program = view.program ? await startProgram(view.program) : null;
  if (!program && view.buttons.size) throw new Error("Missing button handler");
  return {
    nodes: view.nodes,
    dispose: () => program?.dispose(),
    act(action: ExerciseAction): ExerciseUpdate {
      if (!program || !view.buttons.has(action.id)) throw new Error("Unknown action");
      const result = program.run(action);
      if (!record(result) || Object.keys(result).some(k => !["text", "hidden", "disabled", "html", "answer"].includes(k))) {
        throw new Error("Unknown operation");
      }
      const update: ExerciseUpdate = {};
      if ("html" in result) {
        if (typeof result.html !== "string") throw new Error("Invalid replacement");
        view = compileExercise(result.html, true, view.customStyle);
        update.nodes = view.nodes;
      }
      if ("answer" in result) update.answer = checkAnswer(result.answer);
      applyPatches(result, view.ids, update);
      return update;
    },
  };
}
