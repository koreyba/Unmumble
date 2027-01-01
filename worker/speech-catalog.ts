import { assetPath, files, type SpeechFile } from "../lib/dictation/catalog.ts";
import { kokoroPath, kokoroFiles, kokoroDemos } from "../lib/kokoro/assets.ts";

type SpeechAsset = { family: "tinyasr" | "kokoro"; file: SpeechFile; key: string };
export const speechAssets = new Map<string, SpeechAsset>();

// Use one release allowlist for both the publisher and the Worker. Only the
// manifest can select R2 keys. A different digest always creates a new key.
for (const file of files) {
  speechAssets.set(assetPath + file.name, { family: "tinyasr", file, key: "tinyasr/v10/" + file.sha });
}
for (const file of [...kokoroFiles, ...kokoroDemos]) {
  speechAssets.set(kokoroPath + file.name, { family: "kokoro", file, key: "kokoro/v1/" + file.sha });
}
