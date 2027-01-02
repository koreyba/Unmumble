import {
  AuthorizationError, OAuthProvider, getOAuthApi, insufficientScope,
  type OAuthHelpers, type OAuthProviderOptions, type OAuthResourceContext,
} from "@cloudflare/workers-oauth-provider";
import { appSessionTokenFromRequest, hashAppSessionToken, resolveAppSession } from "@/lib/app-session";
import { d1AppSessionStore } from "@/lib/d1-app-sessions";
import { requirePlan } from "@/lib/subscriptions/access";
import { handleMcp } from "./server";
import { learningLanguage } from "@/lib/learning-context";
import { canStudy, studyUnavailable } from "@/lib/study-rollout";

const authorizePath = "/oauth/authorize";
const paths = new Set([
  "/mcp", authorizePath, "/oauth/token", "/oauth/register",
  "/.well-known/oauth-authorization-server", "/.well-known/oauth-protected-resource",
  "/.well-known/oauth-protected-resource/mcp",
]);

export function isMcpPath(path: string) {
  return paths.has(path);
}

function escapeHtml(text: string) {
  return text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;").replaceAll("'", "&#39;");
}

async function authorize(request: Request, env: Env, oauth: OAuthHelpers) {
  const url = new URL(request.url);
  if (url.pathname !== authorizePath) return new Response(null, { status: 404 });
  const user = await resolveAppSession(request, d1AppSessionStore(env.DB));
  if (request.method === "GET") {
    const auth = await oauth.parseAuthRequest(request);
    if (!user) {
      const login = new URL("/sign-in", url);
      login.searchParams.set("returnTo", url.pathname + url.search);
      return Response.redirect(login.href, 303);
    }
    if (await requirePlan(env, user.subject, "core")) {
      return new Response("Connect your agent with Unmumble Core or Pro. Check your plan in Settings.", {
        status: 403, headers: { "Cache-Control": "no-store", "Content-Type": "text/plain; charset=utf-8" },
      });
    }
    const client = await oauth.describeConsent(auth);
    const scope = ["vocabulary", ...["examples", "offline_access"].filter(name => auth.scope.includes(name))];
    const { handle, headers } = await oauth.beginConsent({ ...auth, scope });
    headers.set("Content-Type", "text/html; charset=utf-8");
    headers.set("Cache-Control", "no-store");
    headers.set("Referrer-Policy", "same-origin");
    headers.set("Content-Security-Policy", "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'");
    return new Response(`<!doctype html><html lang="en"><meta charset="utf-8">
      <meta name="viewport" content="width=device-width, initial-scale=1">
      <title>Connect to Unmumble</title>
      <style>body{font:17px/1.5 system-ui;color:#192838;margin:10vh auto;max-width:28rem;padding:1.5rem;overflow-wrap:anywhere}
      button{font:inherit;border:0;padding:.6rem 1rem;border-radius:.6rem;cursor:pointer}button[value=allow]{background:#134d44;color:white}</style>
      <main><strong>Unmumble</strong><h1>Connect ${escapeHtml(client.clientName)}?</h1>
      <p>${client.clientDomain ? escapeHtml(client.clientDomain) : "This app’s name is unverified."}
      Access will go to <strong>${escapeHtml(client.redirectHost)}</strong>.</p>
      ${client.redirectIsLoopback ? "<p>Only continue if you started this connection on this device.</p>" : ""}
      <p>Allow this app to read, add, edit, move and delete vocabulary, record practice history and open practice for
      <strong>${escapeHtml(user.email || user.name)}</strong>. This connection grants access across learning languages.
      The connector URL selects which language to practice.</p>
      ${user.subject.startsWith("demo:play-") ? "<p>This is a shared demo. Use only a test workspace with sample data.</p>" : ""}
      ${scope.includes("examples") ? "<p>Also allow this app to read, add, play and delete saved examples, including captions and audio or video references.</p>" : ""}
      <form method="post" action="${authorizePath}">
      <input type="hidden" name="handle" value="${escapeHtml(handle)}">
      <input type="hidden" name="subject" value="${escapeHtml(user.subject)}">
      <button name="decision" value="allow">Connect</button>
      <button name="decision" value="deny">Cancel</button></form></main></html>`, { headers });
  }
  if (request.method !== "POST") return new Response(null, { status: 405 });
  if (!user || request.headers.get("Origin") !== url.origin) return new Response(null, { status: 403 });
  const form = await request.formData();
  const handle = form.get("handle");
  if (typeof handle !== "string" || form.get("subject") !== user.subject) return new Response(null, { status: 400 });
  if (form.get("decision") !== "allow") {
    const { headers } = await oauth.denyConsent(request, handle);
    return new Response(null, { status: 303, headers });
  }
  const denied = await requirePlan(env, user.subject, "core");
  if (denied) return denied;
  return completeConsent(request, env, oauth, handle, user.subject);
}

async function completeConsent(request: Request, env: Env, oauth: OAuthHelpers, handle: string, subject: string) {
  const approved = await oauth.approveConsent(request, handle);
  const account = await env.DB.prepare(`
    SELECT users.created_at FROM users JOIN app_sessions ON users.id = app_sessions.user_id
    WHERE users.id = ? AND app_sessions.token_hash = ? AND app_sessions.expires_at > ?
  `).bind(subject, await hashAppSessionToken(appSessionTokenFromRequest(request)),
    new Date().toISOString()).first<{ created_at: string }>();
  if (!account) return new Response(null, { status: 401 });
  const { redirectTo } = await oauth.completeAuthorization({
    request: approved.request, userId: encodeURIComponent(subject),
    metadata: {}, scope: approved.request.scope,
    props: { subject, accountCreatedAt: account.created_at },
  });
  approved.headers.set("Location", redirectTo);
  return new Response(null, { status: 303, headers: approved.headers });
}

async function* userGrants(oauth: OAuthHelpers, userId: string) {
  let cursor: string | undefined;
  do {
    const page = await oauth.listUserGrants(userId, { cursor, limit: 50 });
    for (const grant of page.items) {
      if (grant.userId !== userId) throw new Error("OAuth grant owner mismatch");
      yield grant;
    }
    cursor = page.cursor;
  } while (cursor);
}

export async function revokeMcpAccess(env: Env, origin: string, subject: string) {
  const oauth = getOAuthApi(providerOptions(origin), env);
  const userId = encodeURIComponent(subject);
  for await (const grant of userGrants(oauth, userId)) {
    await oauth.revokeGrant(grant.id, userId);
  }
}

// Before account deletion was supported, grants only stored the Google subject.
// Check the original grant time (not the most recent refresh) for those clients.
async function validLegacyGrant(oauth: OAuthHelpers, token: string, subject: string, createdAt: string) {
  const summary = await oauth.unwrapToken(token);
  if (!summary) return false;
  for await (const grant of userGrants(oauth, encodeURIComponent(subject))) {
    if (grant.id === summary.grantId) return grant.createdAt * 1000 >= Date.parse(createdAt);
  }
  return false;
}

function providerOptions(origin: string): OAuthProviderOptions<Env> {
  return {
    apiRoute: "/mcp",
    apiHandler: {
      async fetch(req, bindings, context) {
        const { auth, props } = context as OAuthResourceContext<{ subject: string; accountCreatedAt?: string }>;
        if (!auth.scope.includes("vocabulary")) return insufficientScope(auth, ["vocabulary"]);
        const { subject } = props;
        const user = await bindings.DB.prepare("SELECT id AS subject, email, display_name AS name, created_at FROM users WHERE id = ?")
          .bind(subject).first<{ subject: string; email: string; name: string; created_at: string }>();
        if (!user) return new Response(null, { status: 401 });
        // A recreated account has the same subject. A stale KV replica must
        // never let a grant from the deleted account access the new one.
        const { created_at, ...identity } = user;
        const valid = props.accountCreatedAt === undefined
          ? await validLegacyGrant(getOAuthApi(providerOptions(origin), bindings), auth.token, subject, created_at)
          : props.accountCreatedAt === created_at;
        if (!valid) return new Response(null, { status: 401 });
        // Each request checks the OAuth subject, independent of browser cookies.
        if (!canStudy(bindings, learningLanguage(), subject)) return studyUnavailable();
        const denied = await requirePlan(bindings, subject, "core");
        if (denied) return denied;
        return handleMcp(req, bindings.DB, identity, auth.scope.includes("examples"));
      },
    },
    defaultHandler: {
      fetch: (req, bindings) => authorize(req, bindings, (bindings as Env & { OAUTH_PROVIDER: OAuthHelpers }).OAUTH_PROVIDER),
    },
    authorizeEndpoint: authorizePath, tokenEndpoint: "/oauth/token", clientRegistrationEndpoint: "/oauth/register",
    scopesSupported: ["vocabulary", "examples", "offline_access"], requiredScopes: ["vocabulary"],
    clientIdMetadataDocumentEnabled: true,
    resourceMetadata: { resource: origin + "/mcp", authorization_servers: [origin] },
  };
}

export async function serveMcp(request: Request, env: Env, ctx: ExecutionContext) {
  const { origin, pathname, protocol, hostname } = new URL(request.url);
  if (protocol !== "https:" && !["localhost", "127.0.0.1", "[::1]"].includes(hostname)) {
    return new Response("MCP requires HTTPS outside local development.", { status: 400 });
  }
  const caller = request.headers.get("Origin");
  if (pathname === "/mcp" && caller && ![origin, "https://claude.ai", "https://chatgpt.com", "https://www.meta.ai"].includes(caller)) {
    return new Response(null, { status: 403 });
  }
  const provider = new OAuthProvider<Env>(providerOptions(origin));
  try {
    return await provider.fetch(request, { ...env }, ctx);
  } catch (error) {
    if (error instanceof AuthorizationError) {
      if (error.redirectTo) return Response.redirect(error.redirectTo, 303);
      return new Response("Invalid or expired connection request.", { status: 400 });
    }
    throw error;
  }
}
