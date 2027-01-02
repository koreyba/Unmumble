import { jwtVerify, type JWTPayload, type JWTVerifyGetKey } from "jose";

const ACCESS_ASSERTION_HEADER = "Cf-Access-Jwt-Assertion";
const MAX_ACCESS_TOKEN_LENGTH = 16_384;

// Only the separate, Access-protected Workers preview application can use
// this proof. Never accept a production or stable stage host here.
const previewAudience = "85d7b3fcc999788239cf6f922a2bcf6b63be99dd2e05df2af5e66e7645bea1a4";
export function isProtectedBranchPreview(url: URL, audience: string) {
  return audience === previewAudience
    && /^https:\/\/[a-z0-9][a-z0-9-]*-unmumble-preview\.koreybadenis\.workers\.dev$/.test(url.origin);
}

export type VerifiedAccessIdentity = {
  subject: string;
  email: string;
  name: string;
  givenName?: string;
};

function claimString(payload: JWTPayload, key: string) {
  const value = payload[key];
  return typeof value === "string" ? value : "";
}

function profileClaim(profile: Record<string, unknown>, key: string) {
  const custom = profile.custom;
  const value = profile[key] ?? (custom && typeof custom === "object" && key in custom
    ? (custom as Record<string, unknown>)[key] : undefined);
  return typeof value === "string" ? value.trim().slice(0, 240) : "";
}

export async function verifyAccessJwtIdentity(
  token: string,
  configuration: {
    issuer: string;
    audiences: string[];
    getKey: JWTVerifyGetKey;
    getIdentity?: CloudflareAccessContext["getIdentity"];
  },
) {
  const { payload } = await jwtVerify(token, configuration.getKey, {
    issuer: configuration.issuer,
    audience: configuration.audiences,
  });
  const subject = claimString(payload, "sub");
  if (!subject) throw new Error("Access token subject is missing.");
  const email = claimString(payload, "email").toLowerCase();
  let name = profileClaim(payload, "name");
  let givenName = profileClaim(payload, "given_name");
  // Access sometimes omits Google profile fields from the application JWT.
  // Only enrich the verified account, and let sign-in succeed without a name.
  if (!givenName && email && configuration.getIdentity) {
    const profile = await configuration.getIdentity().catch(() => {
      console.warn("Access profile lookup failed.");
      return undefined;
    });
    if (typeof profile?.email === "string" && profile.email.toLowerCase() === email) {
      givenName = profileClaim(profile, "given_name");
      if (!name || name.includes("@")) name = profileClaim(profile, "name") || name;
      if (!givenName && !name) console.warn("Access profile has no name.");
    } else if (profile) {
      console.warn("Access profile email missing or mismatched.");
    }
  }
  return {
    subject,
    email,
    name: name || givenName || claimString(payload, "preferred_username"),
    ...(givenName ? { givenName } : {}),
  };
}

function boundedToken(value: string | null | undefined) {
  const token = (value || "").trim();
  return token && token.length <= MAX_ACCESS_TOKEN_LENGTH ? token : "";
}

export function accessTokenFromRequest(request: Request) {
  return boundedToken(request.headers.get(ACCESS_ASSERTION_HEADER));
}

export function optionalSessionResponse(identity: VerifiedAccessIdentity | null,
  billingMode: "off" | "enforce" | "observe" = "off", features?: {
    chatLocked?: boolean; videosLocked?: boolean; subscriptionsVisible?: boolean;
  }, studyLanguages?: readonly string[]) {
  return Response.json(
    {
      ...(studyLanguages && studyLanguages.length > 1 ? { studyLanguages } : {}),
      ...(billingMode !== "off" ? { billingMode } : {}),
      user: identity
        ? { id: identity.subject, email: identity.email, name: identity.name, ...features }
        : null,
    },
    { headers: { "Cache-Control": "no-store" } },
  );
}
