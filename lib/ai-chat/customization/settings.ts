import { z } from "zod";

export const englishLevel = z.enum(["A1", "A2", "B1", "B2", "C1", "C2"]);
export type EnglishLevel = z.infer<typeof englishLevel>;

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

export function readCustomization(value: string | null): ChatCustomization {
  if (!value) return defaultCustomization;
  try {
    return storedFields.parse(JSON.parse(value));
  } catch {
    return defaultCustomization;
  }
}
