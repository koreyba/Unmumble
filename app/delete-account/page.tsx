"use client";

import { useEffect, useState, useSyncExternalStore, type FormEvent } from "react";
import { SiteNavigation } from "@/app/components/site-navigation";
import { Button, ButtonLink, Card, Field, TextInput } from "@/app/components/ui";
import { SupportEmail } from "@/app/privacy/legal-document";
import { APP_LOGOUT_HREF, signInHref, type AccountSessionUser } from "@/lib/client-session";
import { audioSession } from "@/lib/chat-audio/cache";
import { clearAccountStorage } from "@/lib/clear-account-storage";
import { copy } from "./copy";
import "./delete-account.css";

function subscribe(update: () => void) {
  window.addEventListener("unmumble-language", update);
  return () => window.removeEventListener("unmumble-language", update);
}

function language() {
  const lang = window.unmumbleLanguage?.state.lang || document.documentElement.lang;
  return lang.startsWith("ru") ? "ru" : "en";
}

type Step = "checking" | "unavailable" | "guest" | "ready" | "confirm" | "sending" | "failed" | "deleted";

export default function DeleteAccount() {
  const lang = useSyncExternalStore(subscribe, language, () => "en" as const);
  const t = copy[lang];
  const [user, setUser] = useState<AccountSessionUser | null>(null);
  const [step, setStep] = useState<Step>("checking");
  const [confirmation, setConfirmation] = useState("");
  const [localWarning, setLocalWarning] = useState(false);
  const busy = step === "sending";

  useEffect(() => {
    if (step !== "checking") return;
    const controller = new AbortController();
    async function checkSession() {
      try {
        const response = await fetch("/api/session", {
          signal: controller.signal, credentials: "same-origin", cache: "no-store",
        });
        if (!response.ok) throw new Error("Account session unavailable");
        const data = await response.json() as { user: AccountSessionUser | null };
        if (controller.signal.aborted) return;
        setUser(data.user);
        setStep(data.user?.id ? "ready" : "guest");
      } catch {
        if (!controller.signal.aborted) setStep("unavailable");
      }
    }
    void checkSession();
    return () => controller.abort();
  }, [step]);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!user || step !== "confirm" || confirmation !== "DELETE") return;
    setStep("sending");
    setConfirmation("");
    try {
      const response = await fetch("/api/delete-account", {
        method: "POST", cache: "no-store", credentials: "same-origin", redirect: "error",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ accountId: user.id, confirmation }),
      });
      if (!response.ok || (await response.json<{ deleted: boolean }>()).deleted !== true) throw new Error("Deletion failed");
    } catch {
      setStep("failed");
      return;
    }
    try {
      clearAccountStorage(window.localStorage, user.id);
    } catch {
      setLocalWarning(true);
    }
    if (!await audioSession(null)) setLocalWarning(true);
    // Older native bridges clear the stored session token only on logout.
    const bridge = (window as Window & { Capacitor?: { isNativePlatform(): boolean } }).Capacitor;
    if (bridge?.isNativePlatform()) {
      try {
        const logout = await fetch(APP_LOGOUT_HREF, { method: "POST", cache: "no-store" });
        if (!logout.ok) setLocalWarning(true);
      } catch {
        setLocalWarning(true);
      }
    }
    setUser(null);
    setStep("deleted");
  }

  return <>
    <SiteNavigation active="settings" focus account={null} />
    <main className="delete-account" lang={lang}>
      {step === "deleted" ? <>
        <h1>{t.success}</h1>
        <p><output>{t.done}</output></p>
        {localWarning && <p role="alert">{t.localWarning}</p>}
        <ButtonLink native href="/">{t.home}</ButtonLink>
      </> : <>
        <h1>{t.title}</h1>
        <p>{t.steps}</p>
        <p>{t.removed}</p>
        <Card padded className="delete-account-card">
          {step === "checking" && <p><output>{t.loading}</output></p>}
          {(step === "failed" || step === "unavailable") && <>
            <p role="alert">{step === "failed" ? t.failed : t.unavailable}</p>
            <Button onClick={() => setStep("checking")}>{t.retry}</Button>
          </>}
          {step === "guest" &&
            <ButtonLink native href={signInHref("/delete-account")} variant="primary">{t.signIn}</ButtonLink>}
          {user && (step === "ready" || step === "confirm" || busy) && <>
            <p>{t.signedIn} <strong>{user.email || user.name || user.id}</strong></p>
            {user.id.startsWith("demo:play-") && <p>{t.demo}</p>}
            {step === "ready"
              ? <Button variant="danger" onClick={() => setStep("confirm")}>{t.start}</Button>
              : <form onSubmit={submit}>
                <Field htmlFor="delete-confirmation" label={t.confirm}>
                  <TextInput id="delete-confirmation" value={confirmation} autoComplete="off"
                    autoCapitalize="characters" spellCheck={false} required disabled={busy}
                    onChange={event => setConfirmation(event.target.value)} />
                </Field>
                <div className="delete-account-actions">
                  <Button disabled={busy} onClick={() => { setConfirmation(""); setStep("ready"); }}>
                    {t.cancel}
                  </Button>
                  <Button variant="danger" type="submit" disabled={confirmation !== "DELETE"} loading={busy}>
                    {t.submit}
                  </Button>
                </div>
              </form>}
          </>}
        </Card>
        <ul><li>{t.retained}</li><li>{t.retention}</li></ul>
        <p>{t.support} <SupportEmail /></p>
        <div className="delete-account-actions">
          <a href="/privacy">{t.privacy}</a>
          <a href="/settings">{t.settings}</a>
        </div>
      </>}
    </main>
  </>;
}
