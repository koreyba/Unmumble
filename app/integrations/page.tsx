"use client";

import { use, useCallback, useEffect, useState } from "react";
import { InstallSettings } from "@/app/components/install-app";
import { InterfaceLanguageSettings, useTranslate } from "@/app/components/interface-language";
import { AppearanceSettings } from "@/app/components/appearance-settings";
import { isFocusView, type ViewPageProps } from "@/app/components/focus-view";
import { GuestSignInLink } from "@/app/components/default-account-widget";
import { SignedInSiteAccount } from "@/app/components/signed-in-site-account";
import { NativeLanguageCombobox, type NativeLanguageOption } from "@/app/components/native-language-combobox";
import { SiteNavigation } from "@/app/components/site-navigation";
import { Badge, Button, ButtonLink, Card, Field, Notice, Skeleton, TextInput } from "@/app/components/ui";
import {
  accountSession,
  signInHref,
  type AccountSessionUser,
} from "@/lib/client-session";

type Integration = {
  provider: "deepl";
  label: string;
  configured: boolean;
  source: "integrations" | "default" | null;
};
type IntegrationsResponse = { integrations?: Integration[]; error?: string };
type LanguageResponse = { nativeLanguage?: string; languages?: NativeLanguageOption[]; error?: string };

export default function IntegrationsPage({ searchParams }: ViewPageProps) {
  const t = useTranslate();
  const focus = isFocusView(use(searchParams).view);
  const [session, setSession] = useState<AccountSessionUser | null>(null);
  const [integration, setIntegration] = useState<Integration | null>(null);
  const [key, setKey] = useState("");
  const [nativeLanguage, setNativeLanguage] = useState("ru");
  const [languages, setLanguages] = useState<NativeLanguageOption[]>([]);
  const [savingLanguage, setSavingLanguage] = useState(false);
  const [languageError, setLanguageError] = useState("");
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const loadStatus = useCallback(async () => {
    const response = await fetch("/api/integrations", { cache: "no-store" });
    const data = await response.json() as IntegrationsResponse;
    if (!response.ok) throw new Error(data.error || "Could not check integrations.");
    setIntegration(data.integrations?.[0] || null);
  }, []);

  const loadLanguages = useCallback(async () => {
    const response = await fetch("/api/settings/native-language", { cache: "no-store" });
    const data = await response.json() as LanguageResponse;
    if (!response.ok) throw new Error(data.error || "Could not load available languages.");
    setNativeLanguage(data.nativeLanguage || "ru");
    setLanguages(data.languages || []);
    setLanguageError("");
  }, []);

  useEffect(() => {
    void (async () => {
      try {
        const currentSession = await accountSession();
        setSession(currentSession);
        if (currentSession) {
          await Promise.all([
            loadStatus(),
            loadLanguages().catch((reason) => {
              setLanguageError(reason instanceof Error ? reason.message : "Could not load available languages.");
            }),
          ]);
        }
      } catch (reason) {
        setError(reason instanceof Error ? reason.message : "Could not check integrations.");
      } finally {
        setLoading(false);
      }
    })();
  }, [loadStatus, loadLanguages]);

  async function saveLanguage(code: string) {
    if (code === nativeLanguage) return;
    setSavingLanguage(true);
    setLanguageError("");
    setNotice("");
    try {
      const response = await fetch("/api/settings/native-language", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ nativeLanguage: code }),
      });
      const data = await response.json() as LanguageResponse;
      if (!response.ok) throw new Error(data.error || "Could not save native language.");
      setNativeLanguage(data.nativeLanguage || code);
      setNotice("Native language saved. New translations will use it.");
    } catch (reason) {
      setLanguageError(reason instanceof Error ? reason.message : "Could not save native language.");
    } finally {
      setSavingLanguage(false);
    }
  }

  async function saveKey() {
    if (!key.trim()) return;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const response = await fetch("/api/integrations", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ provider: "deepl", key: key.trim() }),
      });
      const data = await response.json() as IntegrationsResponse & { error?: string };
      if (!response.ok) throw new Error(data.error || "Could not save the API key.");
      setKey("");
      setIntegration((current) => current
        ? { ...current, configured: true, source: "integrations" }
        : { provider: "deepl", label: "DeepL", configured: true, source: "integrations" });
      setNotice("Personal key saved. It will be used instead of the default key.");
      await loadLanguages().catch((reason) => {
        setLanguages([]);
        setLanguageError(reason instanceof Error ? reason.message : "Could not load available languages.");
      });
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not save the API key.");
    } finally {
      setBusy(false);
    }
  }

  async function removeKey() {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const response = await fetch("/api/integrations?provider=deepl", { method: "DELETE" });
      const data = await response.json() as IntegrationsResponse & { error?: string };
      if (!response.ok) throw new Error(data.error || "Could not delete the API key.");
      const updated = data.integrations?.[0];
      setIntegration((current) => current
        ? {
            ...current,
            configured: updated?.configured ?? false,
            source: updated?.source ?? null,
          }
        : null);
      setNotice(
        updated?.source === "default"
          ? "Personal key removed. The shared beta key is now active."
          : "The key saved on this page was deleted."
      );
      await loadLanguages().catch((reason) => {
        setLanguages([]);
        setLanguageError(reason instanceof Error ? reason.message : "Could not load available languages.");
      });
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not delete the API key.");
    } finally {
      setBusy(false);
    }
  }

  const sourceText = integration?.source === "integrations"
    ? "The key is encrypted and saved only for this account."
    : integration?.source === "default"
      ? "Using the shared beta translation key. You can also connect your own key below."
      : "The key is not configured yet.";

  if (loading) {
    return (
      <>
        <SiteNavigation active="settings" focus={focus} account={<span aria-live="polite" className="site-account-name">{t("Checking account…")}</span>} />
        <main className="page-shell page-shell--narrow">
          <header className="page-header">
            <p className="eyebrow">Unmumble</p>
            <h1>{t("Settings")}</h1>
            <output>{t("Checking your account…")}</output>
          </header>
          <Skeleton className="settings-skeleton" />
        </main>
      </>
    );
  }

  if (focus && !session) {
    return (
      <>
        <SiteNavigation active="settings" focus account={<GuestSignInLink returnTo="/settings" />} />
        <main className="page-shell preferences">
          <header className="page-header"><h1>{t("Settings")}</h1></header>
          <section className="settings-line" aria-labelledby="guest-account">
            <div><h2 id="guest-account">{t("Guest account")}</h2><p>{t("Your progress stays in this browser.")}</p></div>
            <div>
              <p>{t("Sign in to sync your practice, choose a translation language and connect DeepL.")}</p>
              <ButtonLink href={signInHref("/settings")} native variant="primary">{t("Sign in with Google")}</ButtonLink>
            </div>
          </section>
          <AppearanceSettings />
          <InterfaceLanguageSettings />
          <InstallSettings />
        </main>
      </>
    );
  }

  if (!session) {
    return (
      <>
        <SiteNavigation
          active="settings"
          account={<GuestSignInLink returnTo="/settings" />}
        />
        <main className="page-shell page-shell--narrow">
          <header className="page-header">
            <p className="eyebrow">Unmumble</p>
            <h1>{t("Settings")}</h1>
            <p>{t("Your learning pages remain available in guest mode.")}</p>
          </header>
          <InterfaceLanguageSettings />
          <Card as="section" aria-labelledby="settings-sign-in-title" className="settings-card" padded>
            <p className="settings-card__label">{t("Account settings")}</p>
            <h2 id="settings-sign-in-title">{t("Sign in to manage integrations")}</h2>
            <p className="settings-card__text">{t("Connect DeepL and keep its encrypted API key with your account.")}</p>
            <div className="settings-card__actions">
              <ButtonLink href={signInHref("/settings")} native variant="primary">{t("Sign in with Google")}</ButtonLink>
            </div>
          </Card>
        </main>
      </>
    );
  }

  const languageField = (
    <div className="native-language-field">
      <NativeLanguageCombobox
        disabled={savingLanguage || languages.length === 0}
        languages={languages}
        onSelect={(code) => void saveLanguage(code)}
        value={nativeLanguage}
      />
      {savingLanguage && <output className="native-language-status">{t("Saving…")}</output>}
      {languageError && <p className="native-language-error" role="alert">{t(languageError)}</p>}
      {!languageError && languages.length === 0 && (
        <p className="native-language-hint">
          {integration?.configured ? t("DeepL languages are temporarily unavailable.") : t("Connect DeepL to choose a language.")}
        </p>
      )}
      <p className="native-language-hint">{t("Saved translations keep their current language.")}</p>
    </div>
  );
  const keyForm = (
    <div className="settings-card__form">
      <Field
        htmlFor="deepl-key"
        label={integration?.source === "default" ? t("Personal DeepL API key (optional)") : t("DeepL API key")}
      >
        <TextInput
          autoComplete="new-password"
          id="deepl-key"
          onChange={(event) => setKey(event.target.value)}
          placeholder={focus ? t("Paste your DeepL key") :
            integration?.source === "integrations"
              ? t("Enter a replacement key")
              : integration?.source === "default"
                ? t("Paste your DeepL key to override default")
                : t("Paste your DeepL key")
          }
          type="password"
          value={key}
        />
      </Field>
      <div className="settings-card__actions">
        <Button disabled={!key.trim()} loading={busy} onClick={() => void saveKey()} variant="primary">
          {integration?.source === "integrations" ? t("Replace key") : t("Save key")}
        </Button>
        {integration?.source === "integrations" && (
          <Button disabled={busy} onClick={() => void removeKey()} quietDanger>
            {t("Delete")}
          </Button>
        )}
      </div>
    </div>
  );
  if (focus) {
    return (
      <>
        <SiteNavigation active="settings" focus account={<SignedInSiteAccount />} />
        <main className="page-shell preferences">
          <header className="page-header"><h1>{t("Settings")}</h1></header>
          <div className="page-notices">
            {error && <Notice tone="danger">{t(error)}</Notice>}
            {notice && <Notice tone="success">{t(notice)}</Notice>}
          </div>
          <section className="settings-line settings-account" aria-labelledby="account-heading">
            <h2 id="account-heading">{t("Account")}</h2>
            <p className="settings-email">{session.email}</p>
          </section>
          <AppearanceSettings />
          <InterfaceLanguageSettings />
          <InstallSettings />
          <section className="settings-line" aria-labelledby="language-heading">
            <div><h2 id="language-heading">{t("Native language")}</h2><p>{t("For new translations.")}</p></div>
            {languageField}
          </section>
          <section className="settings-line" aria-labelledby="translation-heading">
            <div>
              <h2 id="translation-heading">DeepL</h2>
              <p>{integration?.configured ? t("Connected") : t("Not connected")}</p>
            </div>
            <div>
              <p>{integration?.source === "default" ? t("Using the shared beta key.") : t(sourceText)}</p>
              <details className="key-details" open={!integration?.configured}>
                <summary>{integration?.source === "integrations" ? t("Manage personal key") : t("Connect a personal key")}</summary>
                {keyForm}
                <p>{t("Your key is encrypted and never shown again.")}</p>
              </details>
            </div>
          </section>
        </main>
      </>
    );
  }

  const connectedLabel = integration?.source === "default" ? t("Connected (Beta)") : t("Connected");
  return (
    <>
      <SiteNavigation
        active="settings"
        account={<SignedInSiteAccount />}
      />
      <main className="page-shell page-shell--narrow">
        <header className="page-header">
          <p className="eyebrow">Unmumble</p>
          <h1>{t("Settings")}</h1>
          <p className="settings-email">{session.email}</p>
          <p>{t("Connect services that help you learn. Keys are never returned to the browser after saving.")}</p>
        </header>

        <div className="page-notices">
          {error && <Notice tone="danger">{t(error)}</Notice>}
          {notice && <Notice tone="success">{t(notice)}</Notice>}
        </div>

        <div className="settings-card-stack">
          <InterfaceLanguageSettings />
          <Card as="section" aria-labelledby="native-language-title" className="settings-card native-language-card" padded>
            <p className="settings-card__label">{t("Language")}</p>
            <h2 id="native-language-title">{t("Native Language")}</h2>
            <p className="settings-card__text">{t("Choose the language for new DeepL translations.")}</p>
            {languageField}
          </Card>

          <Card as="section" aria-labelledby="deepl-title" className="settings-card" padded>
            <div className="settings-card__heading">
              <div>
                <p className="settings-card__label">{t("Translation")}</p>
                <h2 id="deepl-title">DeepL</h2>
                <p className="settings-card__text">{t("Translate English phrases into your native language.")}</p>
              </div>
              <Badge tone={integration?.configured ? "success" : "neutral"}>
                {integration?.configured ? connectedLabel : t("Not connected")}
              </Badge>
            </div>

            <p className="settings-card__source">{t(sourceText)}</p>
            {keyForm}
            <p className="settings-card__note">{t("The key is sent over HTTPS, encrypted on the Worker with AES-GCM, and stored in D1. It is never included in API responses.")}</p>
          </Card>
        </div>
      </main>
    </>
  );
}
