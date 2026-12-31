export const NAME_LIMIT = 60;

export type NameFields = {
  display_name: string;
  given_name: string | null;
  preferred_name: string | null;
};

/** Empty means no form of address. null means invalid input. */
export function normalizeName(value: unknown): string | null {
  if (typeof value !== "string" || /[\p{Cc}\p{Zl}\p{Zp}]/u.test(value)) return null;
  const name = value.normalize("NFC").trim().replace(/\p{Zs}+/gu, " ");
  if (!name) return "";
  if (name.length > NAME_LIMIT || !/\p{L}/u.test(name)) return null;
  return /^[\p{L}\p{M}\p{Pd} '\u2019.·\u200c\u200d]+$/u.test(name) ? name : null;
}

export function preferredName(profile: NameFields) {
  if (profile.preferred_name !== null) return normalizeName(profile.preferred_name) ?? "";
  const given = normalizeName(profile.given_name);
  if (given) return given;
  // Existing accounts may have only a display name or an email-like login.
  if (profile.display_name.includes("@")) return "";
  return normalizeName(profile.display_name.trim().split(/\s+/u, 1)[0]) ?? "";
}
