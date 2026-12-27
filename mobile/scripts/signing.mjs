import { createHash, createPublicKey, generateKeyPairSync, verify } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { mode } from "./target.mjs";

export const productionKey = process.env.UNMUMBLE_OTA_KEY || homedir() + "/.config/unmumble/ota.pem";

// Test builds must never trust the release key or produce release signatures.
export function testKey() {
  if (mode === "production") throw new Error("Test-only signing key");
  const path = ".local/" + mode + ".pem";
  if (!existsSync(path)) {
    mkdirSync(".local", { recursive: true, mode: 0o700 });
    const { privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
    writeFileSync(path, privateKey.export({ type: "pkcs8", format: "pem" }), { flag: "wx", mode: 0o600 });
  }
  return readFileSync(path);
}

export function pinnedKey() {
  return mode === "production" ? JSON.parse(readFileSync("capacitor.config.json")).plugins.LiveUpdate.publicKey :
    createPublicKey(testKey()).export({ type: "spki", format: "pem" });
}

export function verifyBundle({ checksum, signature }, bytes) {
  if (createHash("sha256").update(bytes).digest("hex") !== checksum ||
      !verify("sha256", bytes, pinnedKey(), Buffer.from(signature, "base64"))) throw new Error("Invalid OTA archive");
}
