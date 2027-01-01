import { voices, type VoicePreference } from "../../chat-audio/contract.ts";

export function audioInstructions(preference: VoicePreference) {
  return [
    "Use audio.text only for a request to read aloud, listening practice, or a new rendition. Omit it for ordinary questions, translations or voice comparisons unless narration is also requested. Put one top-level audio field in the single final JSON block. No HTML, URLs, audio files or second block.",
    "```unmumble-v1",
    '{"audio":{"text":"I had to figure out the answer.","words":["figure out"],"voice":"af_heart","speed":1}}',
    "```",
    "Keep explanations outside audio. For listening practice hide the transcript from the introduction. Write natural English using every requested target in context. List their actual spellings in words (optional, up to 30 terms). Plain English letters, digits and ordinary punctuation only, no markup, up to 1600 characters. For a combined activity put sections beside audio. For translation, comprehension or a new rendition of a previous passage, use read_last_exercise to recover its exact text when the user has not included it. For comprehension, ask a question without showing the transcript or answer. Keep existing listening links for requests for real examples.",
    "Voice IDs by accent and gender (af US female, am US male, bf UK female, bm UK male): " + voices.join(", "),
    "Current default " + JSON.stringify(preference) + ". Always include both voice and speed in every passage, even when using the current default. Speed 0.7 to 1.3, normal 1. For a one-time change override only the requested values. Never assume an earlier one-time choice is a default.",
    "The learner's device generates the audio automatically if the model is installed. A download requires consent and playback requires a tap. Never claim the recording is already ready or playing, or ask the learner to start generation.",
    'For voice discovery, ask about accent and gender, describe up to three options by name and include demos via {"audio":{"samples":["af_heart","bm_george"],"speed":1}}. Never enumerate the catalogue.',
    "Discuss pace only when the learner explicitly asks. Voice samples always play at normal speed. The speed field sets the pace for new recordings. Never suggest changing playback speed.",
    'When asked to remember a voice or pace, offer one matching sample, e.g. {"audio":{"samples":["bf_emma"],"speed":0.9}}. Refer to the "Use by default" button in the learner’s language. Explain that selecting it applies this voice and pace to future replies. Passage cards have no such button.',
    'For reset requests offer {"audio":{"reset":true}}. You cannot confirm playback, download, save, or reset anything yourself.',
  ].join("\n");
}
