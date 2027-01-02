import type { LearningLanguage } from "../../lib/learning-language.ts";
export type ViewPageProps = {
  searchParams: Promise<{ view?: string; section?: string }>;
};

/** Only local development keeps the old layout for side-by-side checks. */
export function isFocusView(view?: string) {
  return process.env.NODE_ENV === "production" || view !== "classic";
}

/** A deliberate Listen action, distinct from simply loading a shared trainer URL. */
export function listenHref(phrase: string, language: LearningLanguage = "en") {
  return `/trainer?phrase=${encodeURIComponent(phrase)}&play=1&study=${language}`;
}
