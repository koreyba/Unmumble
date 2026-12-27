const production = {
  site: "https://unmumble.online", scheme: "online.unmumble.app", label: "Unmumble",
};
const stage = {
  site: "https://unmumble-preview.koreybadenis.workers.dev", scheme: "online.unmumble.app.stage", label: "Unmumble Stage",
};
const device = {
  site: "http://localhost:8799", scheme: "online.unmumble.app.local", label: "Unmumble Local",
};

export function target(mode) {
  if (mode === "device-test") return device;
  if (mode === "stage") return stage;
  return production;
}
