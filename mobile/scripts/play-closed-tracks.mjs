import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { nativeVersion } from "./native-versions.mjs";

const app = "/androidpublisher/v3/applications/online.unmumble.app";
// "beta" is Play's open track. The second closed track has a custom ID.
const closedTracks = ["alpha", "group-beta"];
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

async function readReleases(request, track) {
  const { releases = [] } = await request("GET", "/tracks/" + track + "/releases");
  if (!releases.length || releases.some(release => release.track !== track)) {
    throw new Error(`Expected an existing closed track with releases: ${track}.`);
  }
  return releases;
}

function alreadySubmitted(track, releases, name, code) {
  let found = false;
  for (const { releaseName, releaseLifecycleState, activeArtifacts } of releases) {
    if (releaseName === name && submitted.has(releaseLifecycleState) &&
        activeArtifacts?.length === 1 && activeArtifacts[0].versionCode === code) {
      found = true;
      continue;
    }
    if (releaseLifecycleState !== published || !activeArtifacts?.length ||
        activeArtifacts.some(a => !Number.isInteger(a.versionCode) || a.versionCode >= code)) {
      throw new Error(`${track} has a pending release or conflicting version code. Check Publishing overview.`);
    }
  }
  return found;
}

function checkTracks(tracks, code) {
  if (tracks.some(item => item.releases?.some(r => r.status === "draft"))) {
    throw new Error("Check Play drafts before retrying.");
  }
  for (const track of closedTracks) {
    const releases = tracks.find(item => item.track === track)?.releases;
    if (!releases?.length || releases.some(r => r.status !== "completed" || !r.versionCodes?.length ||
        r.versionCodes.some(v => !/^[1-9]\d*$/.test(v) || Number(v) >= code))) {
      throw new Error(`Check Play drafts, active rollouts and version codes for ${track} before retrying.`);
    }
  }
}

export async function publishClosedTracks({ request, bundle, version, code }) {
  const name = `${version} (${code})`;
  const existing = [];
  for (const track of closedTracks) {
    const releases = await readReleases(request, track);
    if (bundle && alreadySubmitted(track, releases, name, Number(code))) existing.push(track);
  }
  const targets = closedTracks.join(", ");
  if (!bundle) return "Play access verified for " + targets + ". No changes made.";
  if (!bundle.length) throw new Error("Empty Play bundle.");
  if (existing.length === closedTracks.length) return "Already submitted to " + targets + ": " + name;
  if (existing.length) {
    throw new Error(`${name} exists only on ${existing.join(", ")}. Check both tracks in Play Console before retrying.`);
  }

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
    // Keep both changes in one edit so Play receives one review request.
    for (const track of closedTracks) {
      await request("PUT", edit + "/tracks/" + track, { track, releases: [release] });
    }
    await request("POST", edit + ":validate");
    // The API default cancels an existing review and submits again.
    await request("POST", edit + ":commit?changesInReviewBehavior=ERROR_IF_IN_REVIEW");
  } catch (error) {
    await request("DELETE", edit).catch(() => console.warn("Could not delete the uncommitted Play edit."));
    throw error;
  }
  return "Submitted to Google Play " + targets + ": " + name;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const mode = process.argv[2];
  if (mode === "verify-merge") {
    verifyReleaseMerge(JSON.parse(readFileSync(0, "utf8")), process.env.GITHUB_SHA, nativeVersion().version);
  } else if (mode === "check" || mode === "submit") {
    const bundle = mode === "submit" ? readFileSync(new URL("../release/mobile/unmumble.aab", import.meta.url)) : null;
    console.log(await publishClosedTracks({ request: playClient(process.env.PLAY_TOKEN), bundle, ...nativeVersion() }));
  } else {
    throw new Error("Expected verify-merge, check or submit.");
  }
}
