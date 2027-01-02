import { confirmGoogleLink, resolveGoogleAccount } from "@/lib/google-account";
import {
  clearGoogleCookie, flowCookie, googleAuthorization, googleIdentity, readFlow, type GoogleConfig,
} from "@/lib/google-oidc";
import { guestLoginRedirect } from "@/lib/guest-access";
import type { AuthenticatedUser } from "@/lib/user-context";
import { browserNative } from "@/lib/dictation/catalog";
import { studyFromQuery } from "@/lib/learning-language";
import { publicStudy } from "@/lib/study-rollout";

const headers = {
  "Cache-Control": "private, no-store",
  "Referrer-Policy": "no-referrer",
  "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'",
  "X-Content-Type-Options": "nosniff",
  "X-Robots-Tag": "noindex",
};
const messages = {
  en: {
    confirm: "To keep your saved progress, confirm your existing Unmumble profile once through Cloudflare Access. Choose the same Google account.",
    continue: "Confirm my profile",
    conflict: "We couldn’t match your existing profile. Sign in with the original Google account or contact Unmumble support.",
    error: "Google sign-in did not finish. Please start again from Unmumble.",
    home: "Return to Unmumble",
  },
  ru: {
    confirm: "Чтобы сохранить прогресс, один раз подтвердите свой профиль Unmumble через Cloudflare Access. Выберите тот же аккаунт Google.",
    continue: "Подтвердить профиль",
    conflict: "Не удалось подтвердить профиль. Войдите с исходным аккаунтом Google или обратитесь в поддержку Unmumble.",
    error: "Вход через Google не завершён. Начните заново в Unmumble.",
    home: "Вернуться в Unmumble",
  },
};

function notice(request: Request, status: number, message: "error" | "confirm" | "conflict", cookie = clearGoogleCookie) {
  const language = /^ru\b/i.test(request.headers.get("Accept-Language") ?? "") ? "ru" : "en";
  const t = messages[language];
  const confirm = message === "confirm";
  return new Response(`<!doctype html><html lang="${language}"><meta charset="utf-8">
    <meta name="viewport" content="width=device-width, initial-scale=1">
    <title>Unmumble</title>
    <style>
      :root{color-scheme:light dark}
      body{margin:0;display:grid;min-height:100svh;place-items:center;font:17px/1.5 system-ui,sans-serif}
      main{max-width:25rem;padding:24px}h1{font-size:28px;letter-spacing:-.04em}
      a{display:inline-block;background:#b83220;color:#fff;padding:12px 18px;border-radius:14px;text-decoration:none}
    </style><main><h1>Unmumble</h1><p>${t[message]}</p>
    <a href="${confirm ? "/login?google_legacy=1" : "/"}">${confirm ? t.continue : t.home}</a></main></html>`, {
    status, headers: { ...headers, "Content-Type": "text/html; charset=utf-8", "Set-Cookie": cookie },
  });
}

type Completed = { identity: AuthenticatedUser; location: string };

export async function googleLogin(
  request: Request, env: Env, config: GoogleConfig,
  verifyPreviousLogin: () => Promise<AuthenticatedUser | null>,
): Promise<Response | Completed> {
  const db = env.DB;
  const { pathname, searchParams } = new URL(request.url);
  if (request.method !== "GET") return new Response(null, { status: 405, headers: { ...headers, Allow: "GET" } });
  const legacy = pathname === "/login" && searchParams.has("google_legacy");
  if (!legacy && pathname !== "/auth/google/callback") {
    const next = guestLoginRedirect(request);
    if (next.href.length > 2200) return notice(request, 400, "error");
    const { url, cookie } = await googleAuthorization(config, next.href, publicStudy(env, studyFromQuery(searchParams)));
    return new Response(null, { status: 303, headers: { ...headers, Location: url.href, "Set-Cookie": cookie } });
  }
  const flow = await readFlow(config, request);
  if (!flow) return notice(request, 400, "error");
  if (legacy) {
    if (searchParams.get("google_legacy") !== "1" || searchParams.getAll("google_legacy").length !== 1
      || flow.phase !== "confirm") return notice(request, 400, "error");
    const access = await verifyPreviousLogin();
    if (!access) return notice(request, 401, "conflict");
    const identity = await confirmGoogleLink(db, flow.sub, flow.email, access);
    return identity ? { identity, location: flow.next } : notice(request, 409, "conflict");
  }

  const code = searchParams.get("code");
  if (flow.phase !== "authorize" || searchParams.getAll("state").length !== 1 || searchParams.get("state") !== flow.state
    || searchParams.has("error") || searchParams.getAll("code").length !== 1 || !code || code.length > 4096) {
    return notice(request, 400, "error");
  }
  const profile = await googleIdentity(config, code, flow.verifier, flow.nonce).catch(() => null);
  if (!profile) return notice(request, 401, "error");
  const language = browserNative(request.headers.get("Accept-Language") ?? "", publicStudy(env, flow.study));
  const result = await resolveGoogleAccount(db, request, profile, language);
  if ("user" in result) return { identity: result.user, location: flow.next };
  if (result.error === "conflict") return notice(request, 409, "conflict");
  return notice(request, 200, "confirm", await flowCookie(config, {
    phase: "confirm", sub: profile.sub, email: profile.email, next: flow.next,
  }));
}
