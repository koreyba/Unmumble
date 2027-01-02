import { z } from "zod";
import type { LearningLanguage } from "../../learning-language.ts";

export const englishLevel = z.enum(["A1", "A2", "B1", "B2", "C1", "C2"]);
export type EnglishLevel = z.infer<typeof englishLevel>;

// Older clients use these field names for the active course.
export const chatCustomization = z.object({
  mixEnglish: z.boolean(),
  englishLevel: englishLevel.nullable(),
});
export type ChatCustomization = z.infer<typeof chatCustomization>;

// Only edited fields are written. A null level clears the override via D1 json_patch.
export const customizationPatch = chatCustomization.partial().strict()
  .refine(patch => Object.keys(patch).length > 0);

export const defaultCustomization: ChatCustomization = Object.freeze({ mixEnglish: true, englishLevel: null });

// Older documents may lack fields. Recover each setting independently and ignore unknown keys.
const storedFields = z.object({
  mixEnglish: chatCustomization.shape.mixEnglish.catch(defaultCustomization.mixEnglish),
  englishLevel: chatCustomization.shape.englishLevel.catch(defaultCustomization.englishLevel),
});

// Preserve the original English document at the root. Other courses share
// its JSON column, so a single json_patch merges only the fields edited.
export function storedCustomizationPatch(patch: Partial<ChatCustomization>, study: LearningLanguage) {
  return JSON.stringify(study === "en" ? patch : { [study]: patch });
}

export function readCustomization(value: string | null, study: LearningLanguage = "en"): ChatCustomization {
  if (!value) return defaultCustomization;
  try {
    const document = JSON.parse(value);
    return storedFields.parse(study === "en" ? document : document?.[study] ?? {});
  } catch {
    return defaultCustomization;
  }
}
