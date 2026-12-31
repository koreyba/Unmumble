import { writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "vite";

// Both pages use a synchronous classic script before the existing inline startup.
// Keep one entry point and the same JS target, including older mobile WebViews.
export async function trainerSource() {
  const [result] = await build({
    configFile: false, publicDir: false, logLevel: "error",
    build: {
      write: false, target: ["chrome105", "safari15.4"],
      lib: {
        entry: fileURLToPath(new URL("../lib/trainer/entry.ts", import.meta.url)),
        formats: ["iife"], name: "UnmumbleTrainer",
      },
    },
  });
  const [chunk] = result.output;
  if (result.output.length !== 1 || chunk.type !== "chunk") throw new Error("Trainer must be self-contained");
  return chunk.code;
}

export async function writeTrainerScript(directory) {
  await writeFile(resolve(directory, "trainer-core.js"), await trainerSource());
}

if (process.argv[1] === fileURLToPath(import.meta.url)) await writeTrainerScript("public");
