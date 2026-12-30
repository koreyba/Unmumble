import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";

const mobile = new URL("../", import.meta.url);

function commitCount() {
  const git = (...args) => execFileSync("/usr/bin/git", args, { cwd: mobile, encoding: "utf8" }).trim();
  if (git("rev-parse", "--is-shallow-repository") !== "false") {
    throw new Error("Native build numbers require full Git history. Use fetch-depth: 0 or set ANDROID_VERSION_CODE.");
  }
  return git("rev-list", "--count", "HEAD");
}

// Keep the existing override for local builds. Both platforms use the same number.
export function nativeVersion({
  version = JSON.parse(readFileSync(new URL("package.json", mobile))).version,
  code = process.env.ANDROID_VERSION_CODE ?? commitCount(),
} = {}) {
  if (typeof version !== "string" || !/^(?:0|[1-9]\d*)(?:\.(?:0|[1-9]\d*)){2}$/.test(version)) {
    throw new Error("Expected major.minor.patch in mobile/package.json.");
  }
  if (typeof code !== "string" || !/^[1-9]\d{0,8}$/.test(code)) throw new Error("Invalid native build number.");
  return { version, code };
}
