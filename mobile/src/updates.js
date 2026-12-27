const mode = import.meta.env?.MODE;
export const scheme = "online.unmumble.app" + (mode === "stage" ? ".stage" : mode === "device-test" ? ".local" : "");
export const site = mode === "device-test" ? "http://localhost:8799" :
  mode === "stage" ? "https://unmumble-preview.koreybadenis.workers.dev" : "https://unmumble.online";
export const channel = site + "/mobile/v2/";

export async function stageUpdate(plugin, manifest, current) {
  const { checksum, signature } = manifest ?? {};
  if (typeof checksum !== "string" || !/^[a-f0-9]{64}$/.test(checksum)
      || typeof signature !== "string" || !signature || checksum === current) return;
  const blocked = await plugin.getBlockedBundles();
  if (blocked.bundleIds.includes(checksum)) return;
  const downloaded = await plugin.getDownloadedBundles();
  if (!downloaded.bundleIds.includes(checksum)) {
    await plugin.downloadBundle({
      bundleId: checksum, url: channel + checksum + ".zip", checksum, signature,
    });
  }
  await plugin.setNextBundle({ bundleId: checksum });
}
