// The keys are stable storage / API identifiers. UI and explanation languages
// are independent. Adding a course does not require provisioning users.
export const languages = {
  en: {
    name: "English", youglish: "english", tatoeba: "eng",
    catalog: true, connectedSpeech: true, tours: true, accents: true, chatAudio: true,
    pronunciation: { locale: "en-US", preferredVoices: ["Google US English", "Samantha", "Ava", "Alex", "Allison"] },
    uppercase: /[A-Z]/gu,
    word: /^[a-z]+(?:['-][a-z]+)*$/,
    newChatTitle: "New vocabulary practice",
  },
  de: {
    name: "Deutsch", youglish: "german", tatoeba: "deu",
    catalog: true, connectedSpeech: false, tours: false, accents: false, chatAudio: false,
    pronunciation: { locale: "de-DE", preferredVoices: ["Google Deutsch", "Anna", "Petra"] },
    uppercase: /[A-ZÄÖÜẞ]/gu,
    word: /^[a-zäöüß]+(?:['-][a-zäöüß]+)*$/u,
    newChatTitle: "Neue Wortschatzübung",
  },
} as const;

export type LearningLanguage = keyof typeof languages;
export const languageCodes = Object.keys(languages) as LearningLanguage[];
export function isLearningLanguage(value: unknown): value is LearningLanguage {
  return typeof value === "string" && Object.hasOwn(languages, value);
}
