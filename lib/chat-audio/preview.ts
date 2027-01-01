// Feed completed sentences to Web Audio only after a click. A slow device can
// run out of queued sound. Keep the stream open until the final chunk arrives.
export function speechPreview(changed: (playing: boolean, remaining?: number) => void) {
  let context: AudioContext | undefined;
  let output: GainNode | undefined;
  let volume = 1;
  let end = 0;
  let complete = false;
  const chunks: Float32Array[] = [];

  const remaining = () => context ? Math.max(0, end - context.currentTime) : 0;

  // An external player interrupts without the pause/seek handler setting a position.
  function interrupt() {
    stop(complete ? remaining() : undefined);
  }

  function stop(secondsLeft?: number) {
    document.removeEventListener("chat-audio-play", interrupt);
    if (!context) return;
    void context.close().catch(() => {});
    context = undefined;
    output = undefined;
    changed(false, secondsLeft);
  }

  function schedule(chunk: Float32Array) {
    if (!context || !output) return;
    try {
      const session = context;
      const buffer = session.createBuffer(1, chunk.length, 24000);
      buffer.getChannelData(0).set(chunk);
      const source = session.createBufferSource();
      source.buffer = buffer;
      source.connect(output);
      const start = Math.max(end, session.currentTime);
      end = start + buffer.duration;
      source.onended = () => {
        source.disconnect();
        if (context === session && complete && session.currentTime >= end) stop(0);
      };
      source.start(start);
    } catch { stop(); } // Playback failure must never interrupt the synthesis worker.
  }

  return {
    setVolume(level: number) {
      volume = Math.max(0, Math.min(1, level));
      if (output) output.gain.value = volume;
    },
    // At finish all remaining buffers are queued back-to-back. Prior gaps
    // waiting for synthesis aren't playback time, so count from the end.
    position(duration: number) {
      return Math.max(0, duration - remaining());
    },
    add(chunk: Float32Array) {
      chunks.push(chunk);
      schedule(chunk);
    },
    play() {
      try {
        context = new AudioContext();
        output = context.createGain();
        output.gain.value = volume;
        output.connect(context.destination);
        end = 0;
        changed(true);
        document.addEventListener("chat-audio-play", interrupt);
        const session = context;
        void session.resume().catch(() => { if (context === session) stop(); });
        for (const chunk of chunks) schedule(chunk);
      } catch { stop(); }
    },
    finish() {
      complete = true;
      chunks.length = 0;
      if (context && context.currentTime >= end) stop(0);
    },
    stop: () => stop(),
  };
}
