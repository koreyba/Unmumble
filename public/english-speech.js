// Shared by the React phrase lists and the standalone trainer.
export function getSynth() {
  try {
    if (typeof window === "undefined" || typeof window.SpeechSynthesisUtterance !== "function") return null;
    const synth = window.speechSynthesis;
    return typeof synth?.speak === "function" && typeof synth.cancel === "function" ? synth : null;
  } catch {
    return null;
  }
}

/** @param {SpeechSynthesis} synth */
export function englishVoice(synth) {
  try {
    const online = navigator.onLine;
    // A remote voice can also be the browser's default.
    const voices = synth.getVoices().filter(voice =>
      /^en([-_]|$)/i.test(voice.lang) && (online || voice.localService));
    // Match the extension's preferred voice. Avoid picking arbitrary novelty voices on macOS.
    return voices.find(voice => voice.name === "Google US English")
      ?? voices.find(voice => /^(Samantha|Ava|Alex|Allison)\b/i.test(voice.name))
      ?? voices.find(voice => voice.default);
  } catch {
    // Voice enumeration can be restricted even when speaking by language works.
    return undefined;
  }
}

/** @param {SpeechSynthesis} synth @param {string} text */
export function createEnglishUtterance(synth, text) {
  const utterance = new SpeechSynthesisUtterance(text.trim().replace(/\s+/g, " "));
  const voice = englishVoice(synth);
  if (voice) utterance.voice = voice;
  utterance.lang = voice?.lang || "en-US";
  return utterance;
}
