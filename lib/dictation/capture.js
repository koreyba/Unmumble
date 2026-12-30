// The context resamples the microphone to 16 kHz. Send batches off the render
// thread without ever connecting microphone samples to the speaker output.
class DictationProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    this.samples = new Float32Array(1600);
    this.used = 0;
    this.done = false;
    this.port.onmessage = () => {
      this.done = true;
      if (this.used) this.port.postMessage(this.samples.slice(0, this.used));
      this.port.postMessage(null);
    };
  }

  process(inputs) {
    if (this.done) return false;
    const input = inputs[0][0];
    if (!input) return true;
    for (const sample of input) {
      this.samples[this.used++] = sample;
      if (this.used === this.samples.length) {
        this.port.postMessage(this.samples);
        this.used = 0;
      }
    }
    return true;
  }
}
registerProcessor("dictation-pcm", DictationProcessor);
