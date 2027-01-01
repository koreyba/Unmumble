import { vocab } from "./vocab.ts";

// Keep transient activations small on phones. Split after G2P because a
// single number, time, or abbreviation can expand into many phonemes.
export function encodeSpeech(text: string, phonemize: (sentence: string) => string) {
  const segments = typeof Intl.Segmenter === "function"
    ? Array.from(new Intl.Segmenter("en", { granularity: "sentence" }).segment(text), s => s.segment)
    : text.split(/([.!?])\s+/).flatMap((part, i, parts) => i % 2 ? [] : [part + (parts[i + 1] ?? "")]);
  const chunks: number[][] = [];
  for (const sentence of segments) {
    // Misaki's English lexicon uses unaccented spellings. Keep the original transcript.
    const spoken = sentence.trim().normalize("NFD").replace(/\p{M}/gu, "").replace(/#(?=\d)/g, "number ");
    let line = phonemize(spoken).trim();
    while (line) {
      let end = Math.min(line.length, 120);
      if (end < line.length) {
        const space = line.lastIndexOf(" ", end);
        if (space > 60) end = space;
      }
      const ids = Array.from(line.slice(0, end), c => vocab[c]).filter(id => id !== undefined);
      if (ids.length) chunks.push(ids);
      line = line.slice(end).trimStart();
    }
  }
  if (!chunks.length) throw new Error("No speech");
  return chunks;
}

export function wav(chunks: Float32Array[]) {
  const size = chunks.reduce((sum, chunk) => sum + chunk.length * 2, 0);
  const bytes = new ArrayBuffer(44 + size);
  const view = new DataView(bytes);
  const tag = (offset: number, text: string) => {
    for (let i = 0; i < text.length; i++) view.setUint8(offset + i, text.charCodeAt(i));
  };
  tag(0, "RIFF");
  view.setUint32(4, size + 36, true);
  tag(8, "WAVEfmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, 24000, true);
  view.setUint32(28, 48000, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  tag(36, "data");
  view.setUint32(40, size, true);
  let offset = 44;
  for (const chunk of chunks) {
    for (const sample of chunk) {
      view.setInt16(offset, Math.max(-32768, Math.min(32767, Math.round(sample * 32768))), true);
      offset += 2;
    }
  }
  return new Blob([bytes], { type: "audio/wav" });
}
