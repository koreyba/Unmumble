// The model always runs at FP32. Only compress the finished clip on devices
// with an Opus encoder and decoder. Playback never waits for this cache write.
export async function compressedClip(wav: Blob, signal: AbortSignal): Promise<Blob> {
  if (typeof AudioEncoder !== "function" || !new Audio().canPlayType("audio/webm; codecs=opus")) return wav;
  try {
    const { AudioSample, AudioSampleSource, BufferTarget, Output, WebMOutputFormat, canEncodeAudio } = await import("mediabunny");
    const format = { sampleRate: 24000, numberOfChannels: 1 };
    if (!await canEncodeAudio("opus", format) || signal.aborted) return wav;
    const target = new BufferTarget();
    const output = new Output({ target, format: new WebMOutputFormat() });
    const source = new AudioSampleSource({ codec: "opus", bitrate: 64000 });
    output.addAudioTrack(source);
    await output.start();
    try {
      // lib/kokoro/audio.wav returns a 44-byte PCM16 header and mono samples.
      for (let offset = 44; offset < wav.size; offset += 48000) {
        signal.throwIfAborted();
        const data = await wav.slice(offset, offset + 48000).arrayBuffer();
        const sample = new AudioSample({ data, ...format, format: "s16", timestamp: (offset - 44) / 48000 });
        try { await source.add(sample); } finally { sample.close(); }
      }
      await output.finalize();
      if (target.buffer && target.buffer.byteLength < wav.size) return new Blob([target.buffer], { type: "audio/webm" });
    } catch {
      await output.cancel();
    }
  } catch { /* Optional codec or chunk unavailable. Apply the same quota to PCM. */ }
  return wav;
}
