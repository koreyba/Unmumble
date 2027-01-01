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

function english(limit: number) {
  return z.string().trim().max(limit).normalize()
    .regex(/^[a-zà-åç-ïñ-öù-ýÿ0-9 \n.,!?'"“”‘’()…—–:;£$€%&+@#/-]+$/i)
    // Allow numeric notation (24/7, #1) without admitting paths or links.
    .refine(text => !/(?:^|\D)\/|[/#](?!\d)/.test(text))
    .refine(text => !/\b(?:www\.|https?:|ftp:|mailto:)|[\p{L}\d]\.[a-z]{2,}\b/iu.test(text));
}
const passage = preferenceSchema.extend({
  text: english(1600).regex(/[a-z]/i),
  words: z.array(english(80).regex(/[a-z0-9]/i)).max(30).optional(),
});
const voiceAction = z.union([
  z.strictObject({ samples: z.array(voice).min(1).max(3).transform(ids => [...new Set(ids)]), speed }),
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
  // Metadata alone (e.g. a demo title) isn't an activity. Keep incomplete
  // activity payloads intact so the exercise validator can report them.
  const hasActivity = ["sections", "template", "items", "fields", "restyle"].some(key => Object.hasOwn(rest, key));
  return { audio: resolved, exercise: hasActivity ? JSON.stringify(rest) : null };
}

export function markedTranscript(text: string, words: readonly string[] = []) {
  const terms = [...new Set(words)].sort((a, b) => b.length - a.length)
    .map(word => word.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
  if (!terms.length) return [{ text, mark: false }];
  // Capture the left separator for older WebKit. Each split keeps the
  // unmatched text, the separator and the term. Leave the right separator for the next match.
  return text.split(new RegExp("(^|[^\\p{L}\\p{N}_])(" + terms.join("|") + ")(?![\\p{L}\\p{N}_])", "giu"))
    .map((text, index) => ({ text, mark: index % 3 === 2 }));
}
