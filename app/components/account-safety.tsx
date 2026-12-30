"use client";

import { useState, type FormEvent } from "react";
import { useTranslate } from "./interface-language";
import { Button, ChevronRightIcon, TextInput } from "./ui";

declare global {
  interface Window { unmumbleDemoLogin?: (access: string) => Promise<void> }
}

export function DemoAccess() {
  const t = useTranslate();
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const field = event.currentTarget.elements.namedItem("access") as HTMLInputElement;
    const access = field.value.trim();
    field.value = "";
    setFailed(false);
    setBusy(true);
    try {
      if (window.unmumbleDemoLogin) {
        await window.unmumbleDemoLogin(access);
      } else {
        const response = await fetch("/api/demo-access", {
          method: "POST", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ access }), redirect: "error", cache: "no-store",
        });
        if (!response.ok || (await response.json<{ ok?: boolean }>()).ok !== true) throw new Error("Demo sign-in failed");
      }
      window.location.replace("/settings");
    } catch {
      setBusy(false);
      setFailed(true);
    }
  }

  return (
    <details className="demo-access">
      <summary>{t("demo.title")}</summary>
      <form onSubmit={submit}>
        <p>{t("demo.shared")}</p>
        <label htmlFor="demo-code">{t("demo.code")}</label>
        <TextInput id="demo-code" name="access" type="password" autoComplete="off" required maxLength={64} disabled={busy} />
        {failed && <p role="alert">{t("demo.error")}</p>}
        <Button type="submit" loading={busy} disabled={busy}>{t("demo.enter")}</Button>
      </form>
    </details>
  );
}

export function AccountSafety() {
  const t = useTranslate();
  return <section className="legal-links" aria-labelledby="account-safety">
    <h3 id="account-safety" className="ui-visually-hidden">{t("legal.title")}</h3>
    <a href="/privacy">{t("legal.privacy")} <ChevronRightIcon size={16} /></a>
    <a href="/terms">{t("legal.terms")} <ChevronRightIcon size={16} /></a>
    <a href="/delete-account">{t("legal.delete")} <ChevronRightIcon size={16} /></a>
  </section>;
}
