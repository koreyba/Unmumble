import { z } from "zod";

// v1 IDs are persisted with the assistant text, never with generated audio or a URL.
export const voices = [
  "af_alloy", "af_aoede", "af_bella", "af_heart", "af_jessica", "af_kore", "af_nicole", "af_nova", "af_river", "af_sarah", "af_sky",
  "am_adam", "am_echo", "am_eric", "am_fenrir", "am_liam", "am_michael", "am_onyx", "am_puck", "am_santa",
  "bf_alice", "bf_emma", "bf_isabella", "bf_lily",
  "bm_daniel", "bm_fable", "bm_george", "bm_lewis",
] as const;
const voice = z.enum(voices);
const speed = z.number().min(0.7).max(1.3);
export const preferenceSchema = z.strictObject({ voice, speed });
export type VoicePreference = z.infer<typeof preferenceSchema>;
export const defaultVoice: VoicePreference = { voice: "af_heart", speed: 1 };

const english = z.string().trim().regex(/[A-Za-z]/).regex(/^[A-Za-z0-9 \n.,!?'"“”‘’()…—–:;\-£$%&]+$/);
const passage = preferenceSchema.extend({
  text: english.max(1600),
  words: z.array(english.max(80)).max(30).optional(),
});
const voiceAction = z.union([
  z.strictObject({ samples: z.array(voice).min(1).max(3), speed }),
  z.strictObject({ reset: z.literal(true) }),
]);
export type AudioPassage = z.infer<typeof passage>;
export type AudioAttachment = AudioPassage | z.infer<typeof voiceAction>;

export function resolvePassage(value: unknown, fallback: VoicePreference): AudioPassage | undefined {
  if (!value || typeof value !== "object" || !Object.hasOwn(value, "text")) return undefined;
  // Explicit values must pass validation, even when the caller provides defaults.
  return passage.safeParse({ voice: fallback.voice, speed: fallback.speed, ...value }).data;
}

export function readVoice(value: string | null) {
  if (!value) return null;
  try { return preferenceSchema.safeParse(JSON.parse(value)).data ?? null; } catch { return null; }
}

// The audio slot belongs to the final, bounded unmumble-v1 JSON object. Never
// inspect arbitrary markdown, HTML, nested exercise metadata or streaming text.
export function splitAudio(source: string): { audio?: AudioAttachment; exercise: string | null } {
  const ordinary = { exercise: source };
  if (!source.startsWith("{") || !source.includes('"audio"')) return ordinary;
  let json;
  try { json = JSON.parse(source); } catch { return ordinary; }
  if (!Object.hasOwn(json, "audio")) return ordinary;
  const { audio, ...rest } = json;
  const resolved = resolvePassage(audio, defaultVoice) ?? voiceAction.safeParse(audio).data;
  if (!resolved) return ordinary;
  return { audio: resolved, exercise: Object.keys(rest).length ? JSON.stringify(rest) : null };
}

export function markedTranscript(text: string, words: readonly string[] = []) {
  const terms = [...new Set(words)].sort((a, b) => b.length - a.length)
    .map(word => word.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
  if (!terms.length) return [{ text, mark: false }];
  return text.split(new RegExp("\\b(" + terms.join("|") + ")\\b", "gi"))
    .map((text, index) => ({ text, mark: index % 2 === 1 }));
}
