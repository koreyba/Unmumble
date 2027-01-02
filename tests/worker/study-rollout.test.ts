/// <reference types="@cloudflare/vitest-plugin/types" />
import { createHash } from "node:crypto";
import { createExecutionContext } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { expect, it, vi } from "vitest";
import { appSessionCookie, issueAppSession } from "@/lib/app-session";
import { ensureUser } from "@/lib/auth";
import { d1AppSessionStore } from "@/lib/d1-app-sessions";
import { learningLanguage } from "@/lib/learning-context";
import { AUTHENTICATED_USER_HEADER, encodeUserContext } from "@/lib/user-context";
import worker from "../../worker/index";
import { setupD1 } from "./d1-fixture";

vi.mock("vinext/server/app-router-entry", () => ({
  default: {
    fetch: () => new Response(learningLanguage(), { headers: { "Cache-Control": "public, max-age=300" } }),
  },
}));

setupD1();
const origin = "https://unmumble.online";
const owner = { subject: "owner", name: "Owner", email: "owner@example.test" };
const config = (flag?: string) => ({
  ...env, STUDY_DE: flag,
  BILLING_ADMIN_ID_SHA256: createHash("sha256").update(owner.subject).digest("hex"),
}) as Env;
const send = (bindings: Env, path: string, init?: RequestInit) =>
  worker.fetch(new Request(origin + path, init), bindings, createExecutionContext());

async function login(account = owner) {
  await ensureUser(account);
  const session = await issueAppSession(new Request(origin), account, d1AppSessionStore(env.DB));
  return appSessionCookie(session.token).split(";")[0];
}

async function denied(response: Response) {
  expect(response.status).toBe(503);
  expect(response.headers.get("Cache-Control")).toContain("no-store");
  expect(await response.json()).toMatchObject({ code: "STUDY_UNAVAILABLE" });
}

it("defaults closed on unset or invalid flags and never forwards delayed German requests to English", async () => {
  const cookie = await login();
  for (const flag of [undefined, "off", "ALL", "true"]) {
    const bindings = config(flag);
    const session = await send(bindings, "/api/session", { headers: { cookie } });
    expect(session.headers.get("Cache-Control")).toContain("no-store");
    expect(await session.json()).not.toHaveProperty("studyLanguages");
    for (const path of ["/api/catalog", "/api/phrases", "/api/session", "/mcp"]) {
      await denied(await send(bindings, path + "?study=de", { headers: { cookie } }));
    }
    await denied(await send(bindings, "/api/videos?study=de", { method: "POST", headers: { cookie } }));
    expect(await (await send(bindings, "/api/phrases", { headers: { cookie } })).text()).toBe("en");
    expect(await (await send(bindings, "/api/catalog?study=en")).text()).toBe("en");
  }
});

it("limits the trial to the verified owner on public and private routes", async () => {
  const bindings = config("owner");
  const ownerCookie = await login();
  const otherCookie = await login({ subject: "other", name: "Other", email: "other@example.test" });
  for (const cookie of ["", otherCookie]) {
    const headers = { cookie, [AUTHENTICATED_USER_HEADER]: encodeUserContext(owner) };
    const session = await send(bindings, "/api/session", { headers });
    expect(await session.json()).not.toHaveProperty("studyLanguages");
    await denied(await send(bindings, "/api/catalog?study=de", { headers }));
    await denied(await send(bindings, "/api/phrases?study=de", { method: "POST", headers }));
  }
  const headers = { cookie: ownerCookie };
  const session = await send(bindings, "/api/session", { headers });
  expect(await session.json()).toMatchObject({ studyLanguages: ["en", "de"] });
  const result = await send(bindings, "/api/catalog?study=de", { headers });
  expect(await result.text()).toBe("de");
  expect(result.headers.get("Cache-Control")).toContain("no-store");
  const action = await send(bindings, "/api/phrases?study=de", { method: "POST", headers });
  expect(await action.text()).toBe("de");
});

it("advertises the public rollout to guests without changing login requirements", async () => {
  const bindings = config("all");
  const session = await send(bindings, "/api/session");
  expect(await session.json()).toMatchObject({ user: null, studyLanguages: ["en", "de"] });
  expect(await (await send(bindings, "/api/catalog?study=de")).text()).toBe("de");
  expect((await send(bindings, "/api/phrases?study=de")).status).toBe(401);
  expect((await send(bindings, "/api/catalog?study=de&study=en")).status).toBe(400);
});
