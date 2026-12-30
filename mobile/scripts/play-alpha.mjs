import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { nativeVersion } from "./native-versions.mjs";

const app = "/androidpublisher/v3/applications/online.unmumble.app";
const track = "alpha";
const read = path => readFileSync(new URL(path, import.meta.url), "utf8");

export function verifyReleaseMerge(prs, sha, version) {
  const match = prs.some(pr =>
    pr.merged_at && pr.merge_commit_sha === sha && pr.base.ref === "main" &&
    pr.head.repo?.full_name === "koreyba/Unmumble" &&
    pr.head.ref === "release-please--branches--main--components--mobile" &&
    pr.title === "chore(main): release mobile " + version
  );
  if (!match || !sha || JSON.parse(read("../../.release-please-manifest.json")).mobile !== version) {
    throw new Error("Google Play requires the merged mobile Release Please PR for this version and commit.");
  }
}

function releaseNotes() {
  return ["en-US", "ru-RU"].map(language => {
    const text = read("../play/listing/" + language + "/release-notes.txt").trim();
    if (!text || [...text].length > 500) throw new Error("Invalid Play notes for " + language);
    return { language, text };
  });
}

function playClient(token) {
  if (!token) throw new Error("Missing Google Play access token.");
  return async (method, path, body) => {
    const upload = Buffer.isBuffer(body);
    const url = new URL("https://androidpublisher.googleapis.com");
    const [resource, query = ""] = path.split("?");
    url.pathname = (upload ? "/upload" : "") + app + resource;
    url.search = query;
    const response = await fetch(url, {
      method, redirect: "error", signal: AbortSignal.timeout(upload ? 120000 : 30000),
      headers: {
        Authorization: "Bearer " + token,
        "Content-Type": upload ? "application/octet-stream" : "application/json",
      },
      body: upload ? body : JSON.stringify(body),
    });
    if (!response.ok) {
      const error = await response.json().catch(() => ({}));
      throw new Error(`Play ${method} ${path} returned ${response.status}: ${error.error?.message ?? response.statusText}`);
    }
    if (method !== "DELETE") return response.json();
  };
}

const published = "RELEASE_LIFECYCLE_STATE_PUBLISHED";
const submitted = new Set([
  published, "RELEASE_LIFECYCLE_STATE_IN_REVIEW", "RELEASE_LIFECYCLE_STATE_QUEUED",
  "RELEASE_LIFECYCLE_STATE_APPROVED_NOT_PUBLISHED",
]);

function checkReleases(releases, name, code) {
  const includes = release => release.activeArtifacts?.some(artifact => artifact.versionCode === code);
  if (releases.some(r => r.releaseName === name && includes(r) && submitted.has(r.releaseLifecycleState))) {
    return false;
  }
  if (releases.some(r => r.releaseLifecycleState !== published || !r.activeArtifacts?.length ||
      r.activeArtifacts.some(artifact => artifact.versionCode >= code))) {
    throw new Error("Alpha has a pending release or an equal/newer version code. Check Publishing overview.");
  }
  return true;
}

function checkTracks(tracks, code) {
  const alpha = tracks.find(item => item.track === track);
  const hasDraft = tracks.some(item => item.releases?.some(r => r.status === "draft"));
  if (hasDraft || !alpha?.releases?.length || alpha.releases.some(r =>
    r.status !== "completed" || !r.versionCodes?.length || r.versionCodes.some(v => Number(v) >= code))) {
    throw new Error("Check Play drafts, active rollouts and version codes before retrying.");
  }
}

export async function publishAlpha({ request, bundle, version, code }) {
  const { releases = [] } = await request("GET", "/tracks/alpha/releases");
  if (!releases.length || releases.some(release => release.track !== track)) {
    throw new Error("Expected an existing closed alpha track with releases.");
  }
  if (!bundle) return "Play access verified for alpha. No changes made.";
  if (!bundle.length) throw new Error("Empty Play bundle.");
  const name = `${version} (${code})`;
  if (!checkReleases(releases, name, Number(code))) return "Already submitted to alpha: " + name;

  const release = { name, versionCodes: [code], status: "completed", releaseNotes: releaseNotes() };
  const { id } = await request("POST", "/edits", {});
  if (typeof id !== "string" || !/^[a-zA-Z0-9_-]{1,256}$/.test(id)) {
    throw new Error("Play did not return a valid edit ID.");
  }
  const edit = "/edits/" + id;
  try {
    const { tracks = [] } = await request("GET", edit + "/tracks");
    checkTracks(tracks, Number(code));
    const uploaded = await request("POST", edit + "/bundles?uploadType=media", bundle);
    if (String(uploaded.versionCode) !== code || uploaded.sha256 !== createHash("sha256").update(bundle).digest("hex")) {
      throw new Error("Play bundle version or checksum differs from the signed build.");
    }
    await request("PUT", edit + "/tracks/alpha", { track, releases: [release] });
    await request("POST", edit + ":validate");
    // The API default cancels an existing review and submits again.
    await request("POST", edit + ":commit?changesInReviewBehavior=ERROR_IF_IN_REVIEW");
  } catch (error) {
    await request("DELETE", edit).catch(() => console.warn("Could not delete the uncommitted Play edit."));
    throw error;
  }
  return "Submitted to Google Play closed alpha: " + name;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const mode = process.argv[2];
  if (mode === "verify-merge") {
    verifyReleaseMerge(JSON.parse(readFileSync(0, "utf8")), process.env.GITHUB_SHA, nativeVersion().version);
  } else if (mode === "check" || mode === "submit") {
    const bundle = mode === "submit" ? readFileSync(new URL("../release/mobile/unmumble.aab", import.meta.url)) : null;
    console.log(await publishAlpha({ request: playClient(process.env.PLAY_TOKEN), bundle, ...nativeVersion() }));
  } else {
    throw new Error("Expected verify-merge, check or submit.");
  }
}
