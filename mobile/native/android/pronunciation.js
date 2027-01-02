// Installed by the Android plugin before either the packaged page or an OTA page.
// Implement only the Web Speech calls used by the phrase lists and trainer.
(() => {
  const plugin = window.Capacitor?.Plugins?.Pronunciation;
  if (window !== window.top || !plugin) return;
  try {
    if (typeof window.SpeechSynthesisUtterance === "function"
        && typeof window.speechSynthesis?.speak === "function"
        && typeof window.speechSynthesis.cancel === "function") return;
  } catch {
    // Some WebViews expose the property but block access to the voice service.
  }

  class Utterance {
    constructor(text) { this.text = text; }
  }
  // OTA pages can test for the standard property before speaking a non-English phrase.
  Utterance.prototype.lang = "";
  const synthesis = {
    getVoices: () => [],
    speak(utterance) {
      plugin.speak({ text: utterance.text, lang: utterance.lang }).then(
        () => utterance.onend?.(new Event("end")),
        error => utterance.onerror?.(Object.assign(new Event("error"), {
          error: error?.code === "CANCELED" ? "canceled" : "synthesis-failed",
        })),
      );
    },
    cancel() {
      void plugin.stop().catch(() => {});
    },
  };
  Object.defineProperties(window, {
    SpeechSynthesisUtterance: { value: Utterance, configurable: true },
    speechSynthesis: { value: synthesis, configurable: true },
  });
})();
