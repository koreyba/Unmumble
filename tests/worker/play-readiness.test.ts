/// <reference types="@cloudflare/vitest-plugin/types" />
import { env } from "cloudflare:workers";
import { applyD1Migrations, type D1Migration } from "cloudflare:test";
import { beforeAll, expect, it } from "vitest";
import { APP_SESSION_COOKIE, hashAppSessionToken, resolveAppSession } from "@/lib/app-session";
import { d1AppSessionStore } from "@/lib/d1-app-sessions";
import { reportReply } from "@/lib/ai-chat/reports";
import { createAiChatRepository } from "@/lib/ai-chat/repository";
import { demoAccess } from "../../worker/demo-access";
import { mobileLogin } from "../../worker/mobile-login";

const origin = "https://unmumble.online";
const db = env.DB;
const access = "d".repeat(43);
const request = (path: string, value: unknown, from = origin, cookie = "") => new Request(origin + path, {
  method: "POST", body: JSON.stringify(value),
  headers: { "Content-Type": "application/json", Origin: from, Cookie: cookie },
});

beforeAll(async () => {
  await applyD1Migrations(db, (env as Env & { TEST_MIGRATIONS: D1Migration[] }).TEST_MIGRATIONS);
});

it("disables demo access without a secret and protects the existing signed-in account", async () => {
  const digest = await hashAppSessionToken(access);
  const post = (body: unknown, from?: string, cookie?: string) =>
    demoAccess(request("/api/demo-access", body, from, cookie), db, digest);
  expect((await demoAccess(request("/api/demo-access", { access }), db)).status).toBe(404);
  expect((await post({ access }, "https://example.org")).status).toBe(403);
  expect((await post({ access: "x".repeat(43) })).status).toBe(401);
  expect((await post({ access, challenge: "" })).status).toBe(400);
  const response = await post({ access, subject: "real-user" });
  const cookie = response.headers.get("Set-Cookie")!;
  expect(cookie).toContain("HttpOnly");
  expect(await response.text()).not.toContain(access);
  const session = await resolveAppSession(new Request(origin, { headers: { Cookie: cookie } }), d1AppSessionStore(db));
  expect(session?.subject).toMatch(/^demo:play-/);
  expect((await post({ access }, origin, cookie)).status).toBe(409);
});

it("reusable demo access issues single-use native codes bound to a device proof", async () => {
  const verifier = "v".repeat(43);
  const challenge = await hashAppSessionToken(verifier);
  const digest = await hashAppSessionToken(access);
  const exchange = (code: string, proof: string) => mobileLogin(new Request(origin + "/api/mobile/exchange", {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ code, verifier: proof }),
  }), db);
  for (let run = 0; run < 2; run++) {
    const ticket = await demoAccess(request("/api/demo-access", { access, challenge }), db, digest);
    expect(ticket.headers.has("Set-Cookie")).toBe(false);
    const { code } = await ticket.json<{ code: string }>();
    expect((await exchange(code, "h".repeat(43))).status).toBe(401);
    const result = await exchange(code, verifier);
    const { token } = await result.json<{ token: string }>();
    const viewer = await resolveAppSession(new Request(origin, {
      headers: { Cookie: APP_SESSION_COOKIE + "=" + token },
    }), d1AppSessionStore(db));
    expect(viewer?.email).toBe("play-demo@unmumble.invalid");
    expect((await exchange(code, verifier)).status).toBe(401);
  }
});

it("reports only saved assistant replies owned by this user, once, without copying content", async () => {
  const report = (messageId: string, account = "reporter", from?: string) => reportReply(
    request("/api/ai/reports", { chatId: "chat", messageId }, from), db, account,
  );
  await db.batch([
    db.prepare("INSERT INTO users (id,email,display_name,created_at,updated_at) VALUES ('reporter','t@example.org','T','','')"),
    db.prepare("INSERT INTO ai_chats (id,user_id,title,created_at,updated_at) VALUES ('chat','reporter','Title','','')"),
    ...["user", "assistant"].map((role, sequence) => db.prepare(`INSERT INTO ai_chat_messages
      (id,chat_id,role,sequence,content,status,client_message_id,created_at,updated_at)
      VALUES (?, 'chat', ?, ?, 'sensitive sentence', 'complete', 'client', '', '')`).bind(role, role, sequence + 1)),
  ]);
  expect((await report("user")).status).toBe(404);
  expect((await report("assistant", "other")).status).toBe(404);
  expect((await report("assistant", "reporter", "https://elsewhere.test")).status).toBe(403);
  expect((await report("assistant")).status).toBe(200);
  expect((await report("assistant")).status).toBe(200);
  const rows = await db.prepare("SELECT * FROM feedback_submissions WHERE id LIKE 'ai-report:%'").all();
  expect(rows.results).toHaveLength(1);
  expect(JSON.stringify(rows.results)).not.toContain("sensitive sentence");
  await createAiChatRepository(db).deleteChat("reporter", "chat");
  expect(await db.prepare("SELECT id FROM feedback_submissions WHERE id LIKE 'ai-report:%'").first()).toBeNull();
});
