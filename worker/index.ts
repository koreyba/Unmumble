/** Cloudflare Worker entry point for Unmumble. */
import { isAdminPage, isPlansPage, subscriptionRequest } from "./subscriptions";
import { billingForRequest, mode, includesPlan, subscriptionsVisible } from "@/lib/subscriptions/plans";
import { access } from "@/lib/subscriptions/access";
import handler from "vinext/server/app-router-entry";
import { createRemoteJWKSet } from "jose";
import { backfillTranslations } from "@/app/api/phrases/route";
import { accessTokenFromRequest, optionalSessionResponse, verifyAccessJwtIdentity } from "@/lib/access-session";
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
import { AUTHENTICATED_USER_HEADER, encodeUserContext } from "@/lib/user-context";
import { mobileLogin } from "./mobile-login";
import { demoAccess } from "./demo-access";
import { deleteAccount } from "./delete-account";
import { assetPath, browserNative } from "../lib/dictation/catalog";
import { speechModel } from "./speech-model";
import { previewVideoResponse } from "./preview-video";

const jwksCache = new Map<string, ReturnType<typeof createRemoteJWKSet>>();
const backfillInFlight = new Map<string, Promise<void>>();

const PUBLIC_DOCUMENT_PATHS = new Set([
  "/",
  "/delete-account",
  "/delete-account/",
  "/ai",
  "/ai/",
  "/beta",
  "/beta/",
  "/extension",
  "/extension/",
  "/library",
  "/library/",
  "/trainer",
  "/trainer/",
  "/trainer.html",
  "/practice",
  "/practice/",
  "/chat",
  "/chat/",
  "/videos",
  "/videos/",
  "/progress",
  "/progress/",
  "/settings",
  "/settings/",
  "/integrations",
  "/integrations/",
  "/privacy",
  "/privacy/",
  "/terms",
  "/terms/",
]);
const PUBLIC_DISCOVERY_PATHS = new Set([
  "/robots.txt",
  "/sitemap.xml",
  "/llms.txt",
]);
const PUBLIC_LONG_CACHE_PATHS = new Set([
  "/caption-navigation.js",
  "/youglish-player.js",
  "/feedback-widget.css",
  "/feedback-widget.js",
  "/video-progress-sync.js",
  "/favicon.ico",
  "/favicon.svg",
  "/file.svg",
  "/globe.svg",
  "/og.png",
  "/og-dark.png",
  "/og-video.mp4",
  "/x.png",
  "/x-dark.png",
  "/window.svg",
]);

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
    return await verifyAccessJwtIdentity(token, {
      issuer: config.issuer,
      audiences: config.audiences,
      getKey: jwksFor(config.teamDomain),
      getIdentity: () => accessProfile(config.issuer, token),
    });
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

function publicCacheControl(pathname: string) {
  if (pathname.startsWith("/_next/")) return "public, max-age=31536000, immutable";
  if (PUBLIC_LONG_CACHE_PATHS.has(pathname)) return "public, max-age=86400, stale-while-revalidate=604800";
  // HTML references a particular build's modules. Validate it before use so
  // a navigation after a deployment never starts from yesterday's manifest.
  if (PUBLIC_DOCUMENT_PATHS.has(pathname)) return "private, no-cache, must-revalidate";
  if (PUBLIC_DISCOVERY_PATHS.has(pathname)) return "public, max-age=300, stale-while-revalidate=86400";
  return "";
}

function withPublicCache(response: Response, pathname: string) {
  const cacheControl = publicCacheControl(pathname);
  const existingCacheControl = response.headers.get("Cache-Control") || "";
  if (
    !cacheControl
    || !response.ok
    || response.headers.has("Set-Cookie")
    || /(?:^|[, ])(?:private|no-store)(?:[, ]|$)/i.test(existingCacheControl)
    || existingCacheControl === cacheControl
  ) {
    return response;
  }
  const headers = new Headers(response.headers);
  headers.set("Cache-Control", cacheControl);
  return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
}

function responseWithCookies(body: object, cookies: string[]) {
  const headers = new Headers({ "Cache-Control": "no-store", "Content-Type": "application/json" });
  for (const cookie of cookies) headers.append("Set-Cookie", cookie);
  return new Response(JSON.stringify(body), { headers });
}

function scheduleBackfill(userId: string, request: Request, ctx: ExecutionContext) {
  if (backfillInFlight.has(userId)) return;
  const task = backfillTranslations(userId, request).finally(() => {
    if (backfillInFlight.get(userId) === task) backfillInFlight.delete(userId);
  });
  backfillInFlight.set(userId, task);
  ctx.waitUntil(task);
}

const worker = {
  async fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    const requestUrl = new URL(request.url);
    env = billingForRequest(env, requestUrl);
    const pathname = requestUrl.pathname;
    if (pathname.startsWith(assetPath)) return speechModel(request);
    if (pathname === "/api/demo-access") {
      try {
        return await demoAccess(request, env.DB, (env as Env & { DEMO_CODE_SHA256?: string }).DEMO_CODE_SHA256);
      } catch {
        return sessionUnavailableResponse();
      }
    }
    if (pathname === "/mobile/connect" || pathname === "/api/mobile/exchange") {
      try {
        return await mobileLogin(request, env.DB);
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
        return responseWithCookies({ signedOut: true }, clearAppSessionCookies());
      } catch (error) {
        console.warn("Application session revocation failed:", error instanceof Error ? error.message : "unknown error");
        return sessionUnavailableResponse();
      }
    }

    if (pathname === "/login") {
      const identity = await verifyAccessIdentity(request, env);
      if (!identity) return unauthorizedResponse();
      try {
        await ensureUser(identity, browserNative(request.headers.get("Accept-Language") ?? ""));
        await migrateLegacyOwnerData(identity);
        const issued = await issueAppSession(request, identity, sessionStore);
        const responseHeaders = new Headers({
          "Cache-Control": "no-store",
          Location: guestLoginRedirect(request).toString(),
        });
        responseHeaders.append("Set-Cookie", appSessionCookie(issued.token));
        responseHeaders.append("Set-Cookie", clearLegacySignedOutCookie());
        return new Response(null, { status: 303, headers: responseHeaders });
      } catch (error) {
        console.warn("Application session creation failed:", error instanceof Error ? error.message : "unknown error");
        return sessionUnavailableResponse();
      }
    }

    if (pathname === "/api/session" && (request.method === "GET" || request.method === "HEAD")) {
      try {
        const identity = await resolveAppSession(request, sessionStore);
        if (identity) await migrateLegacyOwnerData(identity);
        const policy = mode(env);
        const plan = identity && policy === "enforce" ? (await access(env, identity.subject)).plan : null;
        const response = optionalSessionResponse(identity, policy, {
          ...(plan ? { chatLocked: plan !== "pro", videosLocked: !includesPlan(plan, "core") } : {}),
          ...(subscriptionsVisible(env) ? { subscriptionsVisible: true } : {}),
        });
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
        const safe = new Response(response.body, response);
        safe.headers.set("X-Frame-Options", "DENY");
        safe.headers.append("Content-Security-Policy", "frame-ancestors 'none'");
        safe.headers.set("Cache-Control", "private, no-store");
        return safe;
      }
      return withPublicCache(response, pathname);
    }

    if (!isAdminPage(pathname) && !isPlansPage(pathname) && isMissingPageRequest(request)) return pageNotFoundResponse(request);

    let identity;
    try {
      identity = await resolveAppSession(request, sessionStore);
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
      const safe = new Response(response.body, response);
      safe.headers.set("Cache-Control", "private, no-store");
      safe.headers.set("X-Frame-Options", "DENY");
      safe.headers.set("X-Robots-Tag", "noindex");
      return safe;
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
} satisfies ExportedHandler<Env>;

export default worker;
