/** Cloudflare Worker entry point for Unmumble. */
import { withLearningLanguage } from "@/lib/learning-context";
import { studyFromQuery } from "@/lib/learning-language";
import { availableStudies, canStudy, publicStudy, studyAudience, studyUnavailable } from "@/lib/study-rollout";
import { isAdminPage, isPlansPage, subscriptionRequest } from "./subscriptions";
import { billingForRequest, mode, includesPlan, subscriptionsVisible } from "@/lib/subscriptions/plans";
import { access } from "@/lib/subscriptions/access";
import handler from "vinext/server/app-router-entry";
import { createRemoteJWKSet } from "jose";
import { scheduleBackfill } from "./schedule-backfill";
import { accessTokenFromRequest, isProtectedBranchPreview, optionalSessionResponse, verifyAccessJwtIdentity } from "@/lib/access-session";
import {
  appSessionCookie,
  clearAppSessionCookies,
  clearLegacySignedOutCookie,
  issueAppSession,
  resolveAppSession,
  revokeAppSession,
} from "@/lib/app-session";
import { ensureUser, migrateLegacyOwnerData } from "@/lib/auth";
import { d1AppSessionStore } from "@/lib/d1-app-sessions";
import { guestLoginRedirect, isPublicGuestRequest } from "@/lib/guest-access";
import { isMcpPath, serveMcp } from "@/lib/mcp/oauth";
import { isMissingPageRequest, pageNotFoundResponse } from "@/lib/page-not-found";
import { AUTHENTICATED_USER_HEADER, encodeUserContext, type AuthenticatedUser } from "@/lib/user-context";
import { clearGoogleCookie, googleConfig, type GoogleBindings } from "@/lib/google-oidc";
import { googleLogin } from "./google-login";
import { mobileLogin } from "./mobile-login";
import { demoAccess } from "./demo-access";
import { deleteAccount } from "./delete-account";
import { assetPath, browserNative } from "../lib/dictation/catalog";
import { kokoroPath } from "../lib/kokoro/assets";
import { speechModel } from "./speech-model";
import { previewVideoResponse } from "./preview-video";
import { privatePageResponse, withPublicCache } from "./response-policy";

const jwksCache = new Map<string, ReturnType<typeof createRemoteJWKSet>>();

function accessConfiguration(env: Env) {
  const teamDomain = (env.ACCESS_TEAM_DOMAIN || "").replace(/^https?:\/\//, "").replace(/\/+$/, "");
  const audiences = (env.ACCESS_AUD || "")
    .split(",")
    .map((value) => value.trim())
    .filter(Boolean);
  if (!teamDomain || !audiences.length) return null;
  return {
    teamDomain,
    audiences,
    issuer: "https://" + teamDomain,
  };
}

function jwksFor(teamDomain: string) {
  const existing = jwksCache.get(teamDomain);
  if (existing) return existing;
  const jwks = createRemoteJWKSet(new URL("https://" + teamDomain + "/cdn-cgi/access/certs"));
  jwksCache.set(teamDomain, jwks);
  return jwks;
}

// Workers with Static Assets don't receive ctx.access. Ask the configured
// Access issuer for the profile using only the verified application JWT.
async function accessProfile(issuer: string, verifiedToken: string) {
  const response = await fetch(issuer + "/cdn-cgi/access/get-identity", {
    headers: { Cookie: "CF_Authorization=" + verifiedToken, Accept: "application/json" },
    redirect: "manual",
    signal: AbortSignal.timeout(2000),
  });
  if (!response.ok) {
    console.warn("Access profile lookup returned HTTP", response.status);
    return undefined;
  }
  return response.json<CloudflareAccessIdentity>();
}

async function verifyAccessIdentity(request: Request, env: Env) {
  const token = accessTokenFromRequest(request);
  const config = accessConfiguration(env);
  if (!token || !config) return null;

  try {
    let profile: ReturnType<typeof accessProfile> | undefined;
    const getIdentity = () => profile ??= accessProfile(config.issuer, token);
    const identity = await verifyAccessJwtIdentity(token, {
      issuer: config.issuer,
      audiences: config.audiences,
      getKey: jwksFor(config.teamDomain),
      getIdentity,
    });
    return {
      identity,
      async viaGoogle() {
        const details = await getIdentity().catch(() => undefined);
        return details?.idp?.type === "google" && details.user_uuid === identity.subject
          && !!identity.email && details.email?.toLowerCase() === identity.email;
      },
    };
  } catch (error) {
    console.warn("Access login identity verification failed:", error instanceof Error ? error.message : "unknown error");
    return null;
  }
}

function unauthorizedResponse() {
  return Response.json(
    { error: "Sign in with Google to use account features." },
    { status: 401, headers: { "Cache-Control": "no-store" } },
  );
}

function sessionUnavailableResponse() {
  return Response.json(
    { error: "Could not check the account session." },
    { status: 503, headers: { "Cache-Control": "no-store" } },
  );
}

function sanitizedHeaders(request: Request) {
  const headers = new Headers(request.headers);
  headers.delete("Cf-Access-Jwt-Assertion");
  headers.delete("Cf-Access-Authenticated-User-Email");
  headers.delete(AUTHENTICATED_USER_HEADER);
  return headers;
}

function responseWithCookies(body: object, cookies: string[]) {
  const headers = new Headers({ "Cache-Control": "no-store", "Content-Type": "application/json" });
  for (const cookie of cookies) headers.append("Set-Cookie", cookie);
  return new Response(JSON.stringify(body), { headers });
}

const routes = {
  async fetch(request: Request, env: Env, ctx: ExecutionContext, requestUrl: URL, owner?: AuthenticatedUser): Promise<Response> {
    env = billingForRequest(env, requestUrl);
    const pathname = requestUrl.pathname;
    const google = googleConfig(env as Env & GoogleBindings, requestUrl);
    if (pathname.startsWith(assetPath) || pathname.startsWith(kokoroPath)) return speechModel(request, env, ctx);
    if (pathname === "/api/demo-access") {
      try {
        return await demoAccess(request, env.DB, (env as Env & { DEMO_CODE_SHA256?: string }).DEMO_CODE_SHA256);
      } catch {
        return sessionUnavailableResponse();
      }
    }
    if (pathname === "/mobile/connect" || pathname === "/api/mobile/exchange") {
      try {
        return await mobileLogin(request, env.DB, google?.primary);
      } catch {
        return sessionUnavailableResponse();
      }
    }
    if (isMcpPath(pathname)) return serveMcp(request, env, ctx);
    const headers = sanitizedHeaders(request);
    const sessionStore = d1AppSessionStore(env.DB);

    if (
      (request.method === "GET" || request.method === "HEAD")
      && (pathname === "/integrations" || pathname === "/integrations/")
    ) {
      return Response.redirect(new URL("/settings", requestUrl), 303);
    }

    if (pathname === "/api/logout" && request.method === "POST") {
      try {
        await revokeAppSession(request, sessionStore);
        return responseWithCookies({ signedOut: true }, [...clearAppSessionCookies(), clearGoogleCookie]);
      } catch (error) {
        console.warn("Application session revocation failed:", error instanceof Error ? error.message : "unknown error");
        return sessionUnavailableResponse();
      }
    }

    if (pathname === "/sign-in" && !google?.primary) {
      // Only carry the destination. The protected confirmation marker belongs
      // exclusively to a completed Google callback, never to a public link.
      if (request.method !== "GET") return new Response(null, { status: 405, headers: { Allow: "GET" } });
      const login = new URL("/login", requestUrl);
      const target = requestUrl.searchParams.get("returnTo");
      if (target && target.length <= 2000) login.searchParams.set("returnTo", target);
      const study = publicStudy(env, studyFromQuery(requestUrl.searchParams));
      if (study) login.searchParams.set("study", study);
      return new Response(null, { status: 303, headers: {
        "Cache-Control": "no-store", "Referrer-Policy": "no-referrer", Location: login.href,
      } });
    }

    if (pathname === "/login" || pathname === "/sign-in"
      || pathname === "/auth/google/start" || pathname === "/auth/google/callback") {
      try {
        let identity, location;
        let linkedPreview = false;
        const direct = pathname !== "/login" || google?.primary || requestUrl.searchParams.has("google_legacy");
        if (direct) {
          if (!google) return new Response(null, { status: 404, headers: { "Cache-Control": "no-store" } });
          const result = await googleLogin(request, env, google,
            async () => (await verifyAccessIdentity(request, env))?.identity ?? null);
          if (result instanceof Response) return result;
          ({ identity, location } = result);
        } else {
          const accessLogin = await verifyAccessIdentity(request, env);
          if (!accessLogin) return unauthorizedResponse();
          identity = accessLogin.identity;
          const study = publicStudy(env, studyFromQuery(requestUrl.searchParams));
          const saved = await ensureUser(identity, browserNative(request.headers.get("Accept-Language") ?? "", study));
          if (!saved && google) {
            // An account created during a pilot must still prove its Google sub.
            requestUrl.pathname = "/auth/google/start";
            return new Response(null, { status: 303, headers: { "Cache-Control": "no-store", Location: requestUrl.href } });
          }
          if (!saved) {
            // Other branch previews share stage D1 but have no registered
            // Google redirect. Read only the original, already-linked profile.
            if (!isProtectedBranchPreview(requestUrl, env.ACCESS_AUD) || !await accessLogin.viaGoogle()) {
              return unauthorizedResponse();
            }
            const existing = await env.DB.prepare(`
              SELECT id FROM users WHERE id = ? AND email = ? AND google_sub IS NOT NULL
              AND id NOT LIKE 'google:%' AND id NOT LIKE 'demo:%' AND id NOT LIKE 'legacy:%'
            `).bind(identity.subject, identity.email).first();
            if (!existing) return unauthorizedResponse();
            linkedPreview = true;
          }
          location = guestLoginRedirect(request).toString();
        }
        if (!linkedPreview) await migrateLegacyOwnerData(identity);
        const issued = await issueAppSession(request, identity, sessionStore);
        const responseHeaders = new Headers({
          "Cache-Control": "no-store",
          "Referrer-Policy": "no-referrer",
          Location: location,
        });
        if (direct) responseHeaders.append("Set-Cookie", clearGoogleCookie);
        responseHeaders.append("Set-Cookie", appSessionCookie(issued.token));
        responseHeaders.append("Set-Cookie", clearLegacySignedOutCookie());
        return new Response(null, { status: 303, headers: responseHeaders });
      } catch {
        // Provider errors can contain identifiers and protocol parameters.
        console.warn("Application session creation failed.");
        return sessionUnavailableResponse();
      }
    }

    if (pathname === "/api/session" && (request.method === "GET" || request.method === "HEAD")) {
      try {
        const identity = owner ?? await resolveAppSession(request, sessionStore);
        if (identity) await migrateLegacyOwnerData(identity);
        const policy = mode(env);
        const plan = identity && policy === "enforce" ? (await access(env, identity.subject)).plan : null;
        const response = optionalSessionResponse(identity, policy, {
          ...(plan ? { chatLocked: plan !== "pro", videosLocked: !includesPlan(plan, "core") } : {}),
          ...(subscriptionsVisible(env) ? { subscriptionsVisible: true } : {}),
        }, availableStudies(env, identity?.subject));
        if (request.method === "HEAD") {
          return new Response(null, { status: response.status, headers: response.headers });
        }
        return response;
      } catch (error) {
        console.warn("Application session lookup failed:", error instanceof Error ? error.message : "unknown error");
        return sessionUnavailableResponse();
      }
    }

    if (isPublicGuestRequest(request)) {
      const response = pathname === "/og-video.mp4"
        ? await previewVideoResponse(request, await env.ASSETS.fetch(request))
        : await handler.fetch(new Request(request, { headers }), env, ctx);
      if (pathname === "/delete-account" || pathname === "/delete-account/") {
        return privatePageResponse(response, "delete-account");
      }
      if (owner) {
        // Trial-only catalog responses must never be reused by a guest.
        const privateResponse = new Response(response.body, response);
        privateResponse.headers.set("Cache-Control", "private, no-store");
        return privateResponse;
      }
      return withPublicCache(response, pathname);
    }

    if (!isAdminPage(pathname) && !isPlansPage(pathname) && isMissingPageRequest(request)) return pageNotFoundResponse(request);

    let identity;
    try {
      identity = owner ?? await resolveAppSession(request, sessionStore);
    } catch (error) {
      console.warn("Application session lookup failed:", error instanceof Error ? error.message : "unknown error");
      return sessionUnavailableResponse();
    }
    if (!identity) {
      if (pathname === "/api/translate" && request.method === "POST" && mode(env) !== "enforce") {
        return handler.fetch(new Request(request, { headers }), env, ctx);
      }
      return unauthorizedResponse();
    }

    if (pathname === "/api/delete-account") return deleteAccount(request, identity, env);
    try {
      const handled = await subscriptionRequest(request, env, identity.subject);
      if (handled) return handled;
    } catch {
      return Response.json({ error: "Could not check subscription." },
        { status: 503, headers: { "Cache-Control": "no-store" } });
    }
    headers.set(AUTHENTICATED_USER_HEADER, encodeUserContext(identity));
    const forwardedRequest = new Request(request, { headers });
    const response = await handler.fetch(forwardedRequest, env, ctx);
    if (isAdminPage(pathname) || isPlansPage(pathname)) {
      return privatePageResponse(response, "subscription");
    }
    const searchParams = requestUrl.searchParams;
    if (
      response.ok
      && request.method === "GET"
      && pathname === "/api/phrases"
      && !searchParams.has("id")
      && response.headers.get("X-Unmumble-Backfill") === "1"
    ) {
      scheduleBackfill(identity.subject, forwardedRequest, ctx);
    }
    return response;
  },
};

export default {
  async fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    const requestUrl = new URL(request.url);
    if (!requestUrl.pathname.startsWith("/api/") && requestUrl.pathname !== "/mcp") return routes.fetch(request, env, ctx, requestUrl);
    const language = requestUrl.searchParams.has("study") ? studyFromQuery(requestUrl.searchParams) : "en";
    if (!language) {
      return Response.json({ error: "Unsupported learning language." }, { status: 400 });
    }
    const audience = studyAudience(env, language);
    if (audience === "off") return studyUnavailable();
    // Trial access to public APIs (including the catalog) needs an identity.
    // Reuse it for account routes. MCP authenticates its own bearer separately.
    let owner: AuthenticatedUser | undefined;
    if (audience === "owner" && requestUrl.pathname !== "/mcp") {
      try {
        const session = await resolveAppSession(request, d1AppSessionStore(env.DB));
        if (!session || !canStudy(env, language, session.subject)) return studyUnavailable();
        owner = session;
      } catch {
        return sessionUnavailableResponse();
      }
    }
    return withLearningLanguage(language, () => routes.fetch(request, env, ctx, requestUrl, owner));
  },
} satisfies ExportedHandler<Env>;
