export const scheme = import.meta.env?.MOBILE_SCHEME ?? "online.unmumble.app";
export const channel = import.meta.env?.MOBILE_CHANNEL ?? "https://unmumble.online/mobile/v2/";

// Only a successfully booted signed bundle can replace the standalone popup.
// Never hand the native bridge HTML, a URL, or the next (staged) bundle's path.
export async function activateBundle(plugin, api, digest) {
  const { currentBundleId } = await plugin.ready();
  // Older binaries on v2 have no syncSelection method. They must still receive updates.
  try {
    await api.syncSelection({ digest: currentBundleId ? digest : "" });
  } catch {
    console.warn("Popup update unavailable. Using the installed popup.");
  }
  return currentBundleId;
}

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
