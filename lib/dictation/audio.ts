// The transport carries raw signed little-endian 16-bit mono samples.
// A fixed format bounds inference time even for untrusted clients.
export const SAMPLE_RATE = 16_000;
export const MAX_SECONDS = 30;
export const MAX_SAMPLES = SAMPLE_RATE * MAX_SECONDS;
export const MIN_SAMPLES = SAMPLE_RATE / 5;
const MAX_ENCODED_LENGTH = Math.ceil(MAX_SAMPLES * 2 / 3) * 4;
export const MAX_BODY_BYTES = MAX_ENCODED_LENGTH + 64;

export function decodeAudio(encoded: unknown): Uint8Array | null {
  if (typeof encoded !== "string" || encoded.length > MAX_ENCODED_LENGTH) return null;
  let raw: string;
  try {
    raw = atob(encoded);
  } catch {
    return null;
  }
  if (raw.length < MIN_SAMPLES * 2 || raw.length % 2 !== 0) return null;
  const pcm = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) pcm[i] = raw.codePointAt(i)!;
  return pcm.some(byte => byte !== 0) ? pcm : null;
}
