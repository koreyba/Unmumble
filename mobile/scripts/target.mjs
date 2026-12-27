import { target } from "../src/targets.js";

function buildMode() {
  if (process.env.UNMUMBLE_LOCAL === "1") return "device-test";
  if (process.env.UNMUMBLE_STAGE === "1") return "stage";
  return "production";
}

export const mode = buildMode();
export const { site, scheme, label } = target(mode);
export const folder = mode === "production" ? "release/mobile" : "release/" + mode + "/mobile";
