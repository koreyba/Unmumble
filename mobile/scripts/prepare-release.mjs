import { existsSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { isAbsolute } from "node:path";
import { fileURLToPath } from "node:url";
import { productionKey } from "./signing.mjs";
import { mode } from "./target.mjs";

if (mode !== "production") throw new Error("Expected production mobile release.");
const options = { cwd: fileURLToPath(new URL("../", import.meta.url)), stdio: "inherit" };
const run = (...args) => execFileSync(process.execPath, args, options);
if (process.env.UNMUMBLE_PREPARED_OTA === "1") {
  // The runner already signed and tested this exact directory. No keys are needed at deploy time.
  run("scripts/attach.mjs");
} else if (!existsSync(productionKey)) {
  if (process.env.UNMUMBLE_OTA_KEY) throw new Error("Configured OTA key not found.");
  run("scripts/live-release.mjs", "restore");
  run("scripts/attach.mjs");
} else {
  if (!existsSync(new URL("../node_modules/@capacitor/core/package.json", import.meta.url))) {
    const npm = process.env.npm_execpath;
    if (!npm || !isAbsolute(npm)) throw new Error("Run npm ci --prefix mobile first.");
    execFileSync(process.execPath, [npm, "ci", "--ignore-scripts"], options);
  }
  for (const script of ["build", "publish", "attach"]) {
    run("scripts/" + script + ".mjs");
  }
}
