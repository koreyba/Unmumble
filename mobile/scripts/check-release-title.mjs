import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const readJson = path => JSON.parse(readFileSync(path, "utf8"));
const config = readJson(new URL("../../release-please-config.json", import.meta.url));
const excluded = config.packages.mobile["exclude-paths"];
const releaseFiles = [
  ".release-please-manifest.json", "mobile/package.json", "mobile/package-lock.json", "mobile/CHANGELOG.md",
];
const buildFiles = new Set([
  "mobile/scripts/native.mjs", "mobile/scripts/native-versions.mjs",
  "mobile/ios/.gitignore", "mobile/ios/App/App.xcodeproj/project.pbxproj",
]);

export function checkReleaseTitle({ title, head }, files) {
  if (head.ref === "release-please--branches--main--components--mobile") {
    const { mobile } = readJson(new URL("../../.release-please-manifest.json", import.meta.url));
    if (title !== "chore(main): release mobile " + mobile ||
        files.length !== releaseFiles.length || !releaseFiles.every(file => files.includes(file))) {
      throw new Error("Keep the generated release title and version files intact.");
    }
    return;
  }

  // Release Please excludes directories, but cannot exclude individual web and build files.
  const relevant = files.filter(file => file.startsWith("mobile/") &&
    !excluded.some(dir => file.startsWith(dir + "/")));
  if (!relevant.length) return;
  const native = relevant.filter(file => buildFiles.has(file) ||
    /^mobile\/(?:native\/|ios\/|capacitor\.config\.json$|package(?:-lock)?\.json$)/.test(file));
  if (native.length) {
    if (/^(fix|feat)\(mobile\): \S/.test(title)) return;
    if (native.every(file => buildFiles.has(file)) && /^chore\(mobile\): \S/.test(title)) return;
    throw new Error("Use fix(mobile): <summary> or feat(mobile): <summary> for native changes.");
  }
  const releaseType = /^(?:feat(?:ure)?|fix)(?:\([^)]*\))?!?:/i;
  const breaking = /^[\w-]+(?:\([^)]*\))?!:/;
  if (releaseType.test(title) || breaking.test(title)) {
    throw new Error("This PR only touches non-native mobile files. Use a non-release title such as chore: <summary>.");
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const { pull_request: pr } = readJson(process.env.GITHUB_EVENT_PATH);
  // A rename across directories must be checked as both a deletion and an addition.
  const changed = execFileSync("/usr/bin/git", [
    "diff", "--name-only", "--no-renames", "-z", pr.base.sha + "..." + pr.head.sha, "--",
  ], { encoding: "utf8" });
  checkReleaseTitle(pr, changed.split("\0").filter(Boolean));
}
