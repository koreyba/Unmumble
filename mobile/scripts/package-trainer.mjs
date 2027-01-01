import { copyFileSync, cpSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { writeTrainerScript } from "../../scripts/trainer-bundle.mjs";
import { mobileTrainer, trainerAssets } from "./trainer-document.mjs";

// These are lazy imports and CSS dependencies, absent from the initial HTML links.
const supporting = [
  "kokoro-licenses.html", "focus-theme.css", "english-speech.js", "selection-toolbar.js", "practice-tour.css", "trainer-tour.js",
  "tour-status.js", "brand/unmumble-logo-dark.png", "brand/unmumble-logo-light.png",
];
const generated = new Set(["mobile-runtime.js", "trainer-core.js", "trainer-media.js"]);

export async function packageTrainer() {
  const html = mobileTrainer(readFileSync("../public/trainer.html", "utf8"));
  const files = new Set([...trainerAssets(html), ...supporting]);
  await writeTrainerScript("www");
  copyFileSync("src/trainer-media.js", "www/trainer-media.js");
  cpSync("../locales", "www/locales", { recursive: true });
  for (const name of files) {
    const output = "www/" + name;
    if (!generated.has(name)) {
      mkdirSync(dirname(output), { recursive: true });
      copyFileSync("../public/" + name, output);
    }
    if (!statSync(output).size) throw new Error("Empty Trainer asset: " + name);
  }
  writeFileSync("www/trainer.html", html);
}
