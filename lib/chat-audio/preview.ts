// Feed completed sentences to Web Audio only after a click. A slow device can
// run out of queued sound. Keep the stream open until the final chunk arrives.
export function speechPreview(changed: (playing: boolean) => void) {
  let context: AudioContext | undefined;
  let end = 0;
  let complete = false;
  const chunks: Float32Array[] = [];

  function stop() {
    document.removeEventListener("chat-audio-play", stop);
    if (!context) return;
    void context.close().catch(() => {});
    context = undefined;
    changed(false);
  }

  function schedule(chunk: Float32Array) {
    if (!context) return;
    try {
      const session = context;
      const buffer = session.createBuffer(1, chunk.length, 24000);
      buffer.getChannelData(0).set(chunk);
      const source = session.createBufferSource();
      source.buffer = buffer;
      source.connect(session.destination);
      const start = Math.max(end, session.currentTime);
      end = start + buffer.duration;
      source.onended = () => {
        source.disconnect();
        if (context === session && complete && session.currentTime >= end) stop();
      };
      source.start(start);
    } catch { stop(); } // Playback failure must never interrupt the synthesis worker.
  }

  return {
    add(chunk: Float32Array) {
      chunks.push(chunk);
      schedule(chunk);
    },
    play() {
      try {
        context = new AudioContext();
        end = 0;
        changed(true);
        document.addEventListener("chat-audio-play", stop);
        const session = context;
        void session.resume().catch(() => { if (context === session) stop(); });
        for (const chunk of chunks) schedule(chunk);
      } catch { stop(); }
    },
    finish() {
      complete = true;
      chunks.length = 0;
      if (context && context.currentTime >= end) stop();
    },
    stop,
  };
}
