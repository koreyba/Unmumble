import { createRemoteJWKSet, EncryptJWT, jwtDecrypt, jwtVerify } from "jose";
import { toBase64Url } from "./base64-url";
import type { GoogleProfile } from "./google-account";
import type { LearningLanguage } from "./learning-language";

export type GoogleBindings = {
  GOOGLE_AUTH_ORIGIN?: string;
  GOOGLE_CLIENT_ID?: string;
  GOOGLE_CLIENT_SECRET?: string;
  GOOGLE_AUTH_MODE?: string;
};

export function googleConfig(env: GoogleBindings, url: URL) {
  if (url.protocol !== "https:" || url.origin !== env.GOOGLE_AUTH_ORIGIN
    || (env.GOOGLE_AUTH_MODE !== undefined && !["pilot", "primary"].includes(env.GOOGLE_AUTH_MODE))
    || !env.GOOGLE_CLIENT_ID || !env.GOOGLE_CLIENT_SECRET) return null;
  return {
    clientId: env.GOOGLE_CLIENT_ID,
    secret: env.GOOGLE_CLIENT_SECRET,
    origin: url.origin,
    redirectUri: url.origin + "/auth/google/callback",
    primary: env.GOOGLE_AUTH_MODE === "primary",
  };
}

export type GoogleConfig = NonNullable<ReturnType<typeof googleConfig>>;
const cookieName = "__Host-unmumble_google";
const lifetime = 600;
const cookieAttrs = "; Path=/; HttpOnly; Secure; SameSite=Lax";
export const clearGoogleCookie = cookieName + "=; Max-Age=0" + cookieAttrs;
const jwks = createRemoteJWKSet(new URL("https://www.googleapis.com/oauth2/v3/certs"));
const random = () => toBase64Url(crypto.getRandomValues(new Uint8Array(32)));
const digest = async (value: string) =>
  new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value)));

type Flow =
  | { phase: "authorize"; state: string; nonce: string; verifier: string; next: string; study?: LearningLanguage }
  | { phase: "confirm"; sub: string; email: string; next: string };

// A host-only encrypted cookie keeps PKCE and return URLs (including mobile
// and MCP parameters) out of Google's parameters, storage and application logs.
const cookieKey = (config: GoogleConfig) => digest("unmumble:google-flow:v1:" + config.secret);
export async function flowCookie(config: GoogleConfig, flow: Flow) {
  const encrypted = await new EncryptJWT(flow).setProtectedHeader({ alg: "dir", enc: "A256GCM" })
    .setAudience(config.origin).setIssuer(config.clientId).setExpirationTime(Math.floor(Date.now() / 1000) + lifetime)
    .encrypt(await cookieKey(config));
  const cookie = cookieName + "=" + encrypted + "; Max-Age=" + lifetime + cookieAttrs;
  if (cookie.length > 4096) throw new Error("Sign-in request too long.");
  return cookie;
}

export async function readFlow(config: GoogleConfig, request: Request) {
  const cookie = (request.headers.get("Cookie") || "").split(";")
    .map(part => part.trim()).find(part => part.startsWith(cookieName + "="));
  if (!cookie || cookie.length > 4096) return null;
  try {
    const { payload } = await jwtDecrypt<Flow>(cookie.slice(cookieName.length + 1), await cookieKey(config), {
      audience: config.origin, issuer: config.clientId, requiredClaims: ["exp"],
      keyManagementAlgorithms: ["dir"], contentEncryptionAlgorithms: ["A256GCM"],
    });
    return payload;
  } catch {
    return null;
  }
}

export async function googleAuthorization(config: GoogleConfig, next: string, study?: LearningLanguage) {
  const state = random(), verifier = random(), nonce = random();
  const url = new URL("https://accounts.google.com/o/oauth2/v2/auth");
  url.search = new URLSearchParams({
    client_id: config.clientId, redirect_uri: config.redirectUri, response_type: "code",
    scope: "openid email profile", prompt: "select_account", nonce, state,
    code_challenge_method: "S256", code_challenge: toBase64Url(await digest(verifier)),
  }).toString();
  const cookie = await flowCookie(config, { phase: "authorize", state, verifier, nonce, next, study });
  return { url, cookie };
}

export async function googleIdentity(
  config: GoogleConfig, code: string, verifier: string, nonce: string,
): Promise<GoogleProfile | null> {
  const response = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST", redirect: "manual", signal: AbortSignal.timeout(8000),
    body: new URLSearchParams({
      grant_type: "authorization_code", client_id: config.clientId, client_secret: config.secret,
      redirect_uri: config.redirectUri, code_verifier: verifier, code,
    }),
  });
  if (!response.ok) return null;
  const { id_token: token } = await response.json<{ id_token?: unknown }>();
  if (typeof token !== "string" || token.length > 16_384) return null;

  const { payload } = await jwtVerify(token, jwks, {
    algorithms: ["RS256"], issuer: ["https://accounts.google.com", "accounts.google.com"],
    audience: config.clientId, requiredClaims: ["exp", "sub", "iat", "nonce"], maxTokenAge: lifetime, clockTolerance: 5,
  });
  if (payload.nonce !== nonce || payload.aud !== config.clientId
    || (payload.azp !== undefined && payload.azp !== config.clientId)
    || typeof payload.sub !== "string" || !/^[\x21-\x7e]{1,255}$/.test(payload.sub)
    || payload.email_verified !== true || typeof payload.email !== "string"
    || payload.email.length > 320 || !/^[^\s@]+@[^\s@]+$/.test(payload.email)) return null;
  const name = (value: unknown) => typeof value === "string" ? value.trim().slice(0, 240) : "";
  return {
    sub: payload.sub, email: payload.email.toLowerCase(), name: name(payload.name),
    givenName: name(payload.given_name) || undefined,
  };
}
