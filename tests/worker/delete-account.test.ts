/// <reference types="@cloudflare/vitest-plugin/types" />
import { getOAuthApi } from "@cloudflare/workers-oauth-provider";
import { env } from "cloudflare:workers";
import { applyD1Migrations, createExecutionContext, type D1Migration } from "cloudflare:test";
import { beforeAll, expect, it, vi } from "vitest";
import { appSessionCookie, hashAppSessionToken, issueAppSession } from "../../lib/app-session";
import { d1AppSessionStore } from "../../lib/d1-app-sessions";
import { ensureUser } from "../../lib/auth";
import { guestLoginRedirect } from "../../lib/guest-access";
import { AUTHENTICATED_USER_HEADER, encodeUserContext } from "../../lib/user-context";
import worker from "../../worker/index";

vi.mock("vinext/server/app-router-entry", () => ({ default: { fetch: () => new Response("app") } }));

const origin = "https://unmumble.online";
const endpoint = "/api/delete-account";
const alice = { subject: "student:alice", name: "Alice", email: "alice@example.test" };
const bob = { subject: "student:bob", name: "Bob", email: "bob@example.test" };
const data = { accountId: alice.subject, confirmation: "DELETE" };
const json = JSON.stringify(data);
const headers = { origin, "content-type": "application/json" };

beforeAll(async () => {
  await applyD1Migrations(env.DB, (env as Env & { TEST_MIGRATIONS: D1Migration[] }).TEST_MIGRATIONS);
});

function send(path: string, init?: RequestInit, bindings = env) {
  return worker.fetch(new Request(new URL(path, origin), init), bindings, createExecutionContext());
}

function remove(cookie: string, bindings = env) {
  return send(endpoint, { method: "POST", headers: { ...headers, cookie }, body: json }, bindings);
}

async function login(user = alice) {
  await ensureUser(user);
  const session = await issueAppSession(new Request(origin), user, d1AppSessionStore(env.DB));
  const cookie = appSessionCookie(session.token).split(";")[0];
  const hash = await hashAppSessionToken(session.token);
  return { cookie, hash };
}

async function current(cookie: string) {
  const response = await send("/api/session", { headers: { cookie } });
  return (await response.json<{ user: { id: string } | null }>()).user?.id;
}

it("makes instructions public, prevents framing, and requires a fresh, deliberate same-origin action", async () => {
  const page = await send("/delete-account");
  expect(page.status).toBe(200);
  expect(page.headers.get("X-Frame-Options")).toBe("DENY");
  expect((await send("/delete-account/")).status).toBe(200);
  expect(guestLoginRedirect(new Request(origin + "/login?returnTo=%2Fdelete-account")).pathname).toBe("/delete-account");
  const { cookie } = await login();
  const post = (body: string, extra: Record<string, string>) =>
    send(endpoint, { method: "POST", headers: extra, body });
  expect((await post(json, { ...headers, [AUTHENTICATED_USER_HEADER]: encodeUserContext(alice) })).status).toBe(401);
  expect((await send(endpoint, { headers: { cookie } })).status).toBe(405);
  expect((await post(json, { cookie })).status).toBe(403);
  expect((await post(json, { ...headers, cookie, origin: "https://other.example" })).status).toBe(403);
  expect((await post(json, { origin, cookie })).status).toBe(415);
  expect((await post("z".repeat(2050), { ...headers, cookie })).status).toBe(413);
  expect((await post("{", { ...headers, cookie })).status).toBe(400);
  expect((await post(json.replace("DELETE", "delete"), { ...headers, cookie })).status).toBe(400);
  expect((await remove((await login(bob)).cookie)).status).toBe(409);
  expect(await current(cookie)).toBe(alice.subject);
});

async function seed(id: string) {
  const run = (sql: string) => env.DB.prepare(sql).bind(id);
  await env.DB.batch([
    run("INSERT INTO phrases (id,text,pattern,source_type,owner_id,created_at,updated_at) VALUES (?1,?1,'x','custom',?1,'x','x')"),
    run(`INSERT INTO special_badge_events (event_id,user_id,badge_id,event_type,created_at,count_after,occurrence)
      VALUES (?1,?1,'explorer','badge.awarded.v1','x',1,'once')`),
    run("INSERT INTO phrase_progress (user_id,phrase_id,created_at,updated_at) VALUES (?1,'common','x','x')"),
    run("INSERT INTO phrase_examples (id,user_id,phrase_id,provider,external_id,query,created_at) VALUES (?1,?1,'common','youtube','id','abc','x')"),
    run("INSERT INTO phrase_meanings (id,user_id,phrase_id,translation,normalized_translation,created_at,updated_at) VALUES (?1,?1,'common','A','a','x','x')"),
    run("INSERT INTO saved_videos (id,user_id,youtube_video_id,created_at,updated_at) VALUES (?1,?1,'example','x','x')"),
    run("INSERT INTO integration_secrets (id,user_id,provider,ciphertext,iv,created_at,updated_at) VALUES (?1,?1,'openai','test','test','x','x')"),
    run("INSERT INTO phrase_practice_events (id,user_id,phrase_id,rating,practiced_at) VALUES (?1,?1,'common','good','x')"),
    run(`INSERT INTO phrase_practice_state (user_id,phrase_id,practice_count,good_count,last_rating,last_practiced_at,
      next_review_at,fsrs_state,fsrs_stability,fsrs_difficulty,fsrs_reps,fsrs_lapses,fsrs_scheduled_days,
      fsrs_learning_step,fsrs_schedule_status,updated_at)
      VALUES (?1,'common',1,1,'good','x','x',1,1,1,1,1,1,1,'review','x')`),
    run("INSERT INTO ai_chats (id,user_id,created_at,updated_at) VALUES (?1,?1,'x','x')"),
    run(`INSERT INTO ai_chat_messages (id,chat_id,role,sequence,status,client_message_id,created_at,updated_at)
      VALUES (?1,?1,'assistant',1,'complete','id','x','x')`),
    run(`INSERT INTO ai_chat_messages (id,chat_id,role,sequence,status,client_message_id,created_at,updated_at)
      VALUES ('prompt:' || ?1,?1,'user',0,'complete','id','x','x')`),
    run(`INSERT INTO ai_chat_practice_items (id,chat_id,text_snapshot,meaning_mode,created_at,updated_at)
      VALUES (?1,?1,'item','all_saved','x','x')`),
    run(`INSERT INTO ai_chat_assistant_attempts (id,user_id,chat_id,user_message_id,assistant_message_id,
      attempt_number,status,lease_expires_at,created_at,updated_at)
      VALUES (?1,?1,?1,'prompt:' || ?1,?1,1,'complete','x','x','x')`),
    run(`INSERT INTO ai_chat_tool_mutation_receipts (id,user_id,chat_id,user_message_id,committed_by_attempt_id,
      provider_tool_call_id,tool_name,operation,target_key,args_json,args_sha256,status,result_json,created_at,completed_at)
      VALUES (?1,?1,?1,'prompt:' || ?1,?1,'call','tool','save','key','{}',printf('%064x',0),'committed','{}','x','x')`),
    run(`INSERT INTO ai_chat_tool_calls (id,user_id,chat_id,user_message_id,assistant_attempt_id,
      provider_tool_call_id,tool_name,args_json,args_sha256,status,receipt_id,created_at)
      VALUES (?1,?1,?1,'prompt:' || ?1,?1,'call','tool','{}',printf('%064x',0),'committed',?1,'x')`),
    run(`INSERT INTO ai_chat_vocabulary_write_proposals (id,user_id,chat_id,user_message_id,assistant_message_id,
      origin_attempt_id,origin_tool_call_id,operation,target_key,mutation_input_json,mutation_input_sha256,
      public_json,status,result_json,receipt_id,decided_at,created_at,updated_at)
      VALUES (?1,?1,?1,'prompt:' || ?1,?1,?1,?1,'save','key','{}',printf('%064x',0),'{}','committed','{}',?1,'x','x','x')`),
    run(`INSERT INTO feedback_submissions (id,category,message,page_url,created_at)
      VALUES ('ai-report:' || ?1,'other','Flagged AI response','/chat','x')`),
  ]);
}

it("erases private data and every session while preserving shared material and other users", async () => {
  const { cookie, hash } = await login();
  const second = await login();
  const other = await login(bob);
  await env.DB.prepare(`INSERT INTO mobile_login_codes (code_hash,challenge,session_hash,expires_at)
    VALUES ('code','challenge',?,'9999')`).bind(hash).run();
  await env.DB.prepare(`INSERT INTO phrases (id,text,pattern,source_type,owner_id,created_at,updated_at)
    VALUES ('common','shared','x','preset',?,'x','x')`).bind(alice.subject).run();
  await seed(alice.subject);
  await seed(bob.subject);
  const response = await remove(cookie);
  expect(response.status).toBe(200);
  expect(response.headers.get("cache-control")).toBe("no-store");
  expect(response.headers.get("set-cookie")).toContain("Max-Age=0");
  expect(await response.json()).toEqual({ deleted: true });
  for (const table of ["app_sessions", "special_badge_events", "phrase_progress", "phrase_examples", "phrase_meanings",
    "phrase_practice_state", "phrase_practice_events", "integration_secrets", "saved_videos", "ai_chats",
    "ai_chat_assistant_attempts", "ai_chat_tool_calls", "ai_chat_tool_mutation_receipts", "ai_chat_vocabulary_write_proposals"]) {
    const { results } = await env.DB.prepare("SELECT DISTINCT user_id FROM " + table).all();
    expect(results, table).toEqual([{ user_id: bob.subject }]);
  }
  for (const table of ["ai_chat_messages", "ai_chat_practice_items"]) {
    const { results } = await env.DB.prepare("SELECT DISTINCT chat_id FROM " + table).all();
    expect(results, table).toEqual([{ chat_id: bob.subject }]);
  }
  expect(await env.DB.prepare("SELECT id FROM feedback_submissions").first("id")).toBe("ai-report:" + bob.subject);
  expect(await env.DB.prepare("SELECT COUNT(*) FROM feedback_submissions").first("COUNT(*)")).toBe(1);
  expect(await env.DB.prepare("SELECT * FROM mobile_login_codes").first()).toBeNull();
  expect(await env.DB.prepare("SELECT id FROM users WHERE id=?").bind(alice.subject).first()).toBeNull();
  expect(await env.DB.prepare("SELECT id FROM phrases WHERE id=?").bind(alice.subject).first()).toBeNull();
  expect(await env.DB.prepare("SELECT owner_id FROM phrases WHERE id='common'").first()).toEqual({ owner_id: null });
  expect(await env.DB.prepare("SELECT owner_id FROM phrases WHERE id=?").bind(bob.subject).first("owner_id")).toBe(bob.subject);
  expect(await current(other.cookie)).toBe(bob.subject);
  expect((await remove(cookie)).status).toBe(401);
  await ensureUser(alice);
  expect(await current(cookie)).toBeUndefined();
  expect(await current(second.cookie)).toBeUndefined();
});

it("rechecks the original session if the user signs out while MCP access is being revoked", async () => {
  const { cookie } = await login();
  const delayed = { list: async () => {
    await send("/api/logout", { method: "POST", headers: { cookie } });
    return { keys: [], list_complete: true };
  } } as unknown as KVNamespace;
  expect((await remove(cookie, { ...env, OAUTH_KV: delayed })).status).toBe(401);
  expect(await current(cookie)).toBeUndefined();
  expect(await env.DB.prepare("SELECT id FROM users WHERE id=?").bind(alice.subject).first("id")).toBe(alice.subject);
});

it("keeps the account and cards if OAuth fails or D1 rolls back, so the owner can retry", async () => {
  const { cookie } = await login();
  await env.DB.prepare(`INSERT INTO phrases (id,text,pattern,source_type,owner_id,created_at,updated_at)
    VALUES ('private','mine','x','custom',?,'x','x')`).bind(alice.subject).run();
  const offline = { list: async () => { throw new Error("offline"); } } as unknown as KVNamespace;
  expect((await remove(cookie, { ...env, OAUTH_KV: offline })).status).toBe(503);
  expect(await current(cookie)).toBe(alice.subject);
  await env.DB.prepare("CREATE TRIGGER reject_delete BEFORE DELETE ON users BEGIN SELECT RAISE(ABORT,'test'); END").run();
  expect((await remove(cookie)).status).toBe(503);
  expect(await current(cookie)).toBe(alice.subject);
  expect(await env.DB.prepare("SELECT id FROM phrases WHERE id='private'").first("id")).toBe("private");
  await env.DB.prepare("DROP TRIGGER reject_delete").run();
  expect((await remove(cookie)).status).toBe(200);
});

it("lets Play reviewers delete a demo account and explicitly re-create it with the same code", async () => {
  const access = "r".repeat(43);
  const verifier = "v".repeat(43);
  const challenge = await hashAppSessionToken(verifier);
  const bindings = { ...env, DEMO_CODE_SHA256: await hashAppSessionToken(access) };
  async function mobileSignIn() {
    const ticket = await send("/api/demo-access", {
      method: "POST", headers, body: JSON.stringify({ access, challenge }),
    }, bindings);
    expect(ticket.status).toBe(200);
    const { code } = await ticket.json<{ code: string }>();
    const exchange = await send("/api/mobile/exchange", {
      method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ code, verifier }),
    }, bindings);
    expect(exchange.status).toBe(200);
    const { token } = await exchange.json<{ token: string }>();
    return appSessionCookie(token).split(";")[0];
  }
  const cookie = await mobileSignIn();
  const accountId = await current(cookie);
  expect(accountId).toMatch(/^demo:play-/);
  await env.DB.prepare(`INSERT INTO phrases (id,text,pattern,source_type,owner_id,created_at,updated_at)
    VALUES ('demo-private','demo','x','custom',?,'x','x')`).bind(accountId).run();
  const response = await send(endpoint, {
    method: "POST", headers: { ...headers, cookie }, body: JSON.stringify({ accountId, confirmation: "DELETE" }),
  }, bindings);
  expect(response.status).toBe(200);
  expect(await env.DB.prepare("SELECT id FROM users WHERE id=?").bind(accountId).first()).toBeNull();
  const next = await mobileSignIn();
  expect(await current(next)).toBe(accountId);
  expect(await current(cookie)).toBeUndefined();
  expect(await env.DB.prepare("SELECT id FROM phrases WHERE owner_id=?").bind(accountId).first()).toBeNull();
});

// Issue genuine SDK grants with both shapes used by Unmumble. The older shape
// has no account timestamp and must remain usable until the account is deleted.
async function grant(subject: string, legacy = false) {
  const resource = origin + "/mcp";
  const stub = { fetch: () => new Response() };
  const oauth = getOAuthApi({
    apiRoute: "/mcp", apiHandler: stub, defaultHandler: stub,
    authorizeEndpoint: "/oauth/authorize", tokenEndpoint: "/oauth/token",
    scopesSupported: ["vocabulary", "offline_access"],
    resourceMetadata: { resource, authorization_servers: [origin] },
  }, env);
  const redirectUri = "https://client.example/callback";
  const { clientId } = await oauth.createClient({
    redirectUris: [redirectUri], tokenEndpointAuthMethod: "none", grantTypes: ["authorization_code", "refresh_token"],
  });
  const verifier = "x".repeat(64);
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier));
  const scope = ["vocabulary", "offline_access"];
  const accountCreatedAt = await env.DB.prepare("SELECT created_at FROM users WHERE id=?").bind(subject).first("created_at");
  const userId = encodeURIComponent(subject);
  const { redirectTo } = await oauth.completeAuthorization({
    request: { clientId, redirectUri, resource, responseType: "code", scope, state: "ok",
      codeChallenge: Buffer.from(digest).toString("base64url"), codeChallengeMethod: "S256" },
    userId, metadata: {}, scope, props: legacy ? { subject } : { subject, accountCreatedAt },
  });
  const token = await send("/oauth/token", { method: "POST", body: new URLSearchParams({
    client_id: clientId, grant_type: "authorization_code", code: new URL(redirectTo).searchParams.get("code")!,
    code_verifier: verifier, redirect_uri: redirectUri, resource,
  }) });
  expect(token.status).toBe(200);
  const { access_token, refresh_token } = await token.json<{ access_token: string; refresh_token: string }>();
  const ping = async () => (await send("/mcp", { method: "POST", headers: {
    authorization: "Bearer " + access_token, "content-type": "application/json", accept: "application/json, text/event-stream",
  }, body: JSON.stringify({ jsonrpc: "2.0", method: "ping", id: 1 }) })).status;
  const refresh = async () => (await send("/oauth/token", { method: "POST", body: new URLSearchParams({
    client_id: clientId, grant_type: "refresh_token", refresh_token, resource,
  }) })).status;
  return { ping, refresh, grants: async () => (await oauth.listUserGrants(userId)).items };
}

it("revokes all OAuth grants, including legacy tokens, and blocks stale replicas after recreation", async () => {
  const { cookie } = await login();
  await login(bob);
  await env.DB.prepare("UPDATE users SET created_at='2024-01-01T00:00:00.000Z' WHERE id=?").bind(alice.subject).run();
  const legacy = await grant(alice.subject, true);
  const recent = await grant(alice.subject);
  const other = await grant(bob.subject);
  expect(await legacy.ping()).toBe(200);
  expect(await recent.ping()).toBe(200);
  expect(await legacy.grants()).toHaveLength(2);
  const snapshots = new Map<string, string>();
  for (const prefix of ["grant:", "token:"]) {
    const { keys } = await env.OAUTH_KV.list({ prefix: prefix + encodeURIComponent(alice.subject) + ":" });
    for (const key of keys) snapshots.set(key.name, (await env.OAUTH_KV.get(key.name))!);
  }
  expect((await remove(cookie)).status).toBe(200);
  expect(await recent.grants()).toHaveLength(0);
  expect(await other.grants()).toHaveLength(1);
  expect(await other.ping()).toBe(200);
  expect(await legacy.ping()).toBe(401);
  expect(await recent.ping()).toBe(401);
  expect(await legacy.refresh()).toBe(400);
  expect(await recent.refresh()).toBe(400);
  await ensureUser(alice);
  await env.DB.prepare("UPDATE users SET created_at='2099-01-01T00:00:00.000Z' WHERE id=?").bind(alice.subject).run();
  for (const [name, value] of snapshots) await env.OAUTH_KV.put(name, value);
  expect(await legacy.ping()).toBe(401);
  expect(await recent.ping()).toBe(401);
});
