export const mode = process.env.UNMUMBLE_LOCAL === "1" ? "device-test" :
  process.env.UNMUMBLE_STAGE === "1" ? "stage" : "production";
export const folder = mode === "production" ? "release/mobile" : "release/" + mode + "/mobile";
