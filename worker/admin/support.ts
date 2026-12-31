import { z } from "zod";

// The creation time distinguishes a recreated account with the same ID.
export const support = z.object({
  target: z.object({ id: z.string().min(1), createdAt: z.string() }).strict(),
  reason: z.string().trim().min(1).max(240),
});
