import type { AuthenticatedUser } from "@/lib/user-context";

const copy = {
  en: {
    title: "Sign in to the app",
    subtitle: "Continue with this profile to sync your vocabulary and progress.",
    approve: "Open Unmumble",
    another: "Choose another Google account",
    note: "Continue only if you started sign-in in the Unmumble app on this device.",
    directNote: "Switching also changes your profile on this website. You stay signed in to Google.",
    switchNote: "Switching also changes your profile here and ends the Cloudflare Access session for all apps on this team. You stay signed in to Google.",
    single: "Only one account in your browser? Add another in Google, then choose again.",
    google: "Manage Google accounts",
  },
  ru: {
    title: "Вход в приложение",
    subtitle: "Продолжите с этим профилем, чтобы синхронизировать словарь и прогресс.",
    approve: "Открыть Unmumble",
    another: "Выбрать другой аккаунт Google",
    note: "Продолжайте, только если сами начали вход в приложении Unmumble на этом устройстве.",
    directNote: "Выбранный профиль откроется и на сайте. Вход в Google сохранится.",
    switchNote: "Выбранный профиль откроется и на сайте. Сеанс Cloudflare Access завершится во всех приложениях команды. Вход в Google сохранится.",
    single: "В браузере один профиль? Добавьте другой в Google и повторите выбор.",
    google: "Аккаунты Google",
  },
};

function escape(value: string) {
  return value.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;");
}

// The same-origin form deliberately needs no JavaScript and no third-party content.
export function mobileApproval(user: AuthenticatedUser, locale: string, switched: boolean, directGoogle = false) {
  const language = /^ru\b/i.test(locale) ? "ru" : "en";
  const t = copy[language];
  const label = escape(user.email || user.name);
  return `<!doctype html>
<html lang="${language}">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${t.title} · Unmumble</title>
  <style>
    :root{color-scheme:light dark;--paper:#fbfaf7;--card:white;--ink:#20201f;--quiet:#66635e;--line:#e4e1dc;--wash:#f3f1ee;--accent:#c53721}
    @media(prefers-color-scheme:dark){
      :root{--paper:#141416;--card:#1d1d1f;--ink:#f7f5f2;--quiet:#b8b6b2;--line:#39393b;--wash:#29292c}
    }
    *{box-sizing:border-box}
    body{margin:0;min-height:100vh;min-height:100svh;display:grid;place-items:center;background:var(--paper);color:var(--ink);
      font:16px/1.48 system-ui,sans-serif;padding:clamp(16px,5vw,36px)}
    main{width:min(100%,26rem);min-width:0}
    section{padding:clamp(20px,5vw,32px);border:1px solid var(--line);border-radius:26px;background:var(--card);box-shadow:0 12px 40px #362c2410}
    img{display:block;width:175px;height:auto;margin:0 auto 28px}
    h1{font-size:clamp(26px,7vw,34px);line-height:1.13;letter-spacing:-.05em;margin:0}
    p{margin:12px 0 18px;font-size:15px;color:var(--quiet)}
    .profile{background:var(--wash);border-radius:16px;display:flex;align-items:center;gap:12px;padding:14px;font-size:15px;overflow-wrap:anywhere}
    svg{width:24px;flex:none}
    button{display:block;width:100%;margin-top:12px;padding:13px;border-radius:16px;background:var(--accent);border:1px solid transparent;
      color:white;font:650 16px/1.35 system-ui,sans-serif;cursor:pointer}
    button[value=switch]{background:transparent;color:inherit;border-color:var(--line)}
    button:hover{filter:brightness(.93)}button[value=switch]:hover{background:var(--wash)}
    button:focus-visible,a:focus-visible{outline:3px solid #ee6b52;outline-offset:3px}
    a{color:inherit}small{display:block;margin:14px 0 0;color:var(--quiet);font-size:13px}
    aside{margin:18px 12px 0;font-size:14px;color:var(--quiet);text-align:center}
    @media(max-width:375px){section{padding:16px}.profile{font-size:14px;padding:12px;gap:8px}button{font-size:15px}}
  </style>
</head>
<body><main>
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="/brand/unmumble-logo-dark.svg">
    <img alt="Unmumble" width="1845" height="505" src="/brand/unmumble-logo-light.svg">
  </picture>
  <section>
    <h1>${t.title}</h1>
    <p>${t.subtitle}</p>
    <div class="profile">
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" aria-hidden="true">
        <circle cx="12" cy="12" r="10"/><circle cx="12" cy="9" r="3.2"/><path d="M5 19q7-10 14 0"/>
      </svg><strong>${label}</strong>
    </div>
    <form method="post">
      <input type="hidden" name="account" value="${escape(user.subject)}">
      <button name="intent" value="approve">${t.approve}</button>
      <button name="intent" value="switch">${t.another}</button>
    </form>
    <small>${directGoogle ? t.directNote : t.switchNote}</small>
    ${switched ? `<small>${t.single} <a rel="noopener noreferrer" target="_blank" href="https://myaccount.google.com/">${t.google}</a></small>` : ""}
  </section>
  <aside>${t.note}</aside>
</main></body></html>`;
}
