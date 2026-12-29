import { SAMPLE_RATE } from "./audio";
import type { DictationProvider } from "./provider";

export const WHISPER = "@cf/openai/whisper";

// This particular Workers AI model expects the bytes of a complete audio file.
function wav(pcm: Uint8Array) {
  const bytes = new Uint8Array(44 + pcm.length);
  const header = new DataView(bytes.buffer);
  header.setUint32(0, 0x52494646); // RIFF
  header.setUint32(4, bytes.length - 8, true);
  header.setUint32(8, 0x57415645); // WAVE
  header.setUint32(12, 0x666d7420); // fmt
  header.setUint32(16, 16, true);
  header.setUint16(20, 1, true); // linear PCM
  header.setUint16(22, 1, true); // mono
  header.setUint32(24, SAMPLE_RATE, true);
  header.setUint32(28, SAMPLE_RATE * 2, true);
  header.setUint16(32, 2, true);
  header.setUint16(34, 16, true);
  header.setUint32(36, 0x64617461); // data
  header.setUint32(40, pcm.length, true);
  bytes.set(pcm, 44);
  return bytes;
}

export function cloudflareWhisper(ai: Ai): DictationProvider {
  return {
    name: "Cloudflare",
    // Model unit price before the account-wide free allowance.
    // https://developers.cloudflare.com/workers-ai/models/whisper/
    microUsdPerMinute: 453,
    async transcribe(pcm, signal) {
      const result = await ai.run(WHISPER, { audio: Array.from(wav(pcm)) }, { signal });
      return result.text;
    },
  };
}
