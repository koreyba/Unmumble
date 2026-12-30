import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { copyFileSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { nativeVersion } from "./native-versions.mjs";

const github = (...args) => execFileSync("/usr/bin/gh", args, { encoding: "utf8" }).trim();
const digest = file => createHash("sha256").update(readFileSync(file)).digest("hex");

// Only the binaries from this run's verified artifact belong on the draft.
// Retry missing uploads without replacing existing files or publishing a release.
export function attachRelease(directory, sha, gh = github) {
  const { version, code } = nativeVersion();
  const tag = "mobile-v" + version;
  const ref = gh("api", "repos/{owner}/{repo}/git/ref/tags/" + tag, "--jq", ".object.sha");
  if (!sha || ref !== sha) throw new Error("Tag does not point to this build: " + tag);
  const draft = () => {
    const release = JSON.parse(gh("release", "view", tag, "--json", "tagName,isDraft,assets"));
    if (!release.isDraft || release.tagName !== tag) throw new Error("Expected matching draft: " + tag);
    return release.assets;
  };
  const assets = draft();
  const binaries = ["apk", "aab"].map(ext => {
    const name = `Unmumble-${version}-${code}.${ext}`;
    copyFileSync(join(directory, "unmumble." + ext), join(directory, name));
    return name;
  });
  const sums = binaries.map(name => digest(join(directory, name)) + "  " + name + "\n");
  writeFileSync(join(directory, "SHA256SUMS"), sums.join(""));

  function missing(uploads) {
    return [...binaries, "SHA256SUMS"].filter(name => {
      const existing = uploads.find(asset => asset.name === name);
      if (!existing) return true;
      if (existing.digest !== "sha256:" + digest(join(directory, name))) {
        throw new Error("Conflicting release asset: " + name);
      }
      return false;
    });
  }
  const pending = missing(assets);
  if (!pending.length) return;
  gh("release", "upload", tag, ...pending.map(name => join(directory, name)));
  if (missing(draft()).length) throw new Error("Incomplete draft: " + tag);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  attachRelease(fileURLToPath(new URL("../release/mobile/", import.meta.url)), process.env.GITHUB_SHA);
}
