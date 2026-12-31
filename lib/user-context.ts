import { fromBase64Url, toBase64Url } from "./base64-url.ts";

export type AuthenticatedUser = {
  subject: string;
  email: string;
  name: string;
};

export const AUTHENTICATED_USER_HEADER = "x-unmumble-user";

function cleanString(value: unknown, limit: number) {
  return typeof value === "string" ? value.trim().slice(0, limit) : "";
}

export function normalizeUserContext(input: {
  subject?: unknown;
  email?: unknown;
  name?: unknown;
}): AuthenticatedUser | null {
  const subject = cleanString(input.subject, 240);
  const email = cleanString(input.email, 320).toLowerCase();
  const name = cleanString(input.name, 240);
  if (!subject || (email && !email.includes("@"))) return null;
  return { subject, email, name };
}

export function encodeUserContext(user: AuthenticatedUser) {
  return toBase64Url(new TextEncoder().encode(JSON.stringify(user)));
}

export function decodeUserContext(value: string | null | undefined): AuthenticatedUser | null {
  if (!value || value.length > 2_000) return null;
  try {
    const parsed = JSON.parse(new TextDecoder().decode(fromBase64Url(value))) as {
      subject?: unknown;
      email?: unknown;
      name?: unknown;
    };
    return normalizeUserContext(parsed);
  } catch {
    return null;
  }
}
