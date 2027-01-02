import { z } from "zod";

export const chatCustomization = z.object({
  mixEnglish: z.boolean(),
});
export type ChatCustomization = z.infer<typeof chatCustomization>;

const storedFields = chatCustomization.partial();
export const customizationPatch = storedFields.strict()
  .refine(patch => Object.keys(patch).length > 0);

export const defaultCustomization: ChatCustomization = Object.freeze({ mixEnglish: true });

// Stored documents can predate an option. Never forward unknown fields to the model.
export function readCustomization(value: string | null): ChatCustomization {
  if (!value) return defaultCustomization;
  try {
    const parsed = storedFields.safeParse(JSON.parse(value));
    return parsed.success ? { ...defaultCustomization, ...parsed.data } : defaultCustomization;
  } catch {
    return defaultCustomization;
  }
}
