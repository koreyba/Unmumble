import { cloudflareWhisper, WHISPER } from "./cloudflare-whisper";

export interface DictationProvider {
  readonly name: string;
  readonly microUsdPerMinute: number;
  transcribe(pcm: Uint8Array, signal: AbortSignal): Promise<string>;
}

type Configuration = {
  AI?: Ai;
  DICTATION_PROVIDER?: string;
  DICTATION_MODEL?: string;
};

// Keep model-specific codecs and credentials behind this server-only boundary.
export function getDictationProvider(config: Configuration): DictationProvider | null {
  if (config.DICTATION_PROVIDER === "cloudflare" && config.DICTATION_MODEL === WHISPER && config.AI) {
    return cloudflareWhisper(config.AI);
  }
  return null;
}

export function usesTinyAsr(config: Configuration) {
  return config.DICTATION_PROVIDER === "tinyasr" && config.DICTATION_MODEL === "tinyasr-v10";
}
