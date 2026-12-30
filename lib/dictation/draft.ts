export const DICTATION_PREFIX = "dictation:";
export const SPOKEN_PREFIX = "spoken:";

// Offsets are local to the editable draft. Only the last remaining receipt
// travels with the message, regardless of how many clips went into it.
type VoiceSpan = { id: string; start: number; end: number };
export type ChatDraft = { text: string; voice?: VoiceSpan[] };
export type UpdateDraft = (text: string, voice?: VoiceSpan[]) => void;

export function voiceId(value: unknown) {
  return typeof value === "string" && value.startsWith(DICTATION_PREFIX) ? value : undefined;
}

// A rejected send restores the trimmed text, so its offsets must match.
export function trimDraft(draft: ChatDraft): ChatDraft {
  const text = draft.text.trim();
  if (!draft.voice || text === draft.text) return { text, voice: draft.voice };
  const offset = draft.text.length - draft.text.trimStart().length;
  const voice = draft.voice.map(({ id, start, end }) => ({
    id, start: Math.max(0, start - offset), end: Math.min(text.length, end - offset),
  }));
  return { text, voice };
}

// The old selection bounds the unchanged prefix and suffix. Without those
// bounds a replacement ending in the same punctuation can retain a receipt.
export function editDraft(previous: ChatDraft, text: string, selection?: { start: number; end: number }): ChatDraft {
  if (!previous.voice || !text.trim()) return { text };
  const before = previous.text;
  const limit = Math.min(selection?.start ?? before.length, text.length);
  let left = 0;
  while (left < limit && before[left] === text[left]) left++;
  const suffixLimit = selection?.end ?? left;
  let right = before.length;
  const shift = text.length - before.length;
  while (right > suffixLimit && right + shift > left && before[right - 1] === text[right + shift - 1]) right--;

  const voice: VoiceSpan[] = [];
  for (const { id, start, end } of previous.voice) {
    const prefixEnd = Math.min(end, left);
    const suffixStart = Math.max(start, right);
    if (before.slice(start, prefixEnd).trim()) voice.push({ id, start, end: prefixEnd });
    if (before.slice(suffixStart, end).trim()) voice.push({ id, start: suffixStart + shift, end: end + shift });
  }
  return voice.length ? { text, voice } : { text };
}
