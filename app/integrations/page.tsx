"use client";

import { use, useCallback, useEffect, useState } from "react";
import { SubscriptionPanel } from "@/app/components/subscription-panel";
import { InstallSettings } from "@/app/components/install-app";
import { InterfaceLanguageSettings, useTranslate } from "@/app/components/interface-language";
import { AppearanceSettings } from "@/app/components/appearance-settings";
import { AccountSafety, DemoAccess } from "@/app/components/account-safety";
import { isFocusView, listenHref, type ViewPageProps } from "@/app/components/focus-view";
import { GuestSignInLink } from "@/app/components/default-account-widget";
import { SignedInSiteAccount } from "@/app/components/signed-in-site-account";
import { NativeLanguageCombobox, type NativeLanguageOption } from "@/app/components/native-language-combobox";
import { SiteNavigation } from "@/app/components/site-navigation";
import { ArrowUpRightIcon, Badge, Button, ButtonLink, Card, Field, Notice, Skeleton, TextInput } from "@/app/components/ui";
import {
  accountSession,
  signInHref,
  type AccountSessionUser,
} from "@/lib/client-session";

function ExtensionLink() {
  const t = useTranslate();
  return (
    <div className="settings-line">
      <div>
        <h2>{t("home.chrome")}</h2>
        <p>{t("extension.settingsHint")}</p>
      </div>
      <div><ButtonLink href="/extension" native>{t("extension.settingsAction")} <ArrowUpRightIcon size={16} /></ButtonLink></div>
    </div>
  );
}

function AssistantLink() {
  const t = useTranslate();
  return (
    <div className="settings-line">
      <h2>{t("connect.link")}</h2>
      <div><ButtonLink href="/ai" native>{t("connect.guide")} <ArrowUpRightIcon size={16} /></ButtonLink></div>
    </div>
  );
}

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
      setNotice("settings.savedLanguage");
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
        <SiteNavigation active="settings" focus={focus} account={<span aria-live="polite" className="site-account-name">{t("auth.checking")}</span>} />
        <main className="page-shell page-shell--narrow">
          <header className="page-header">
            <p className="eyebrow">Unmumble</p>
            <h1>{t("nav.settings")}</h1>
            <output>{t("auth.checkingHint")}</output>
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
          <header className="page-header"><h1>{t("nav.settings")}</h1></header>
          <section className="settings-line" aria-labelledby="guest-account">
            <div><h2 id="guest-account">{t("settings.guestAccount")}</h2><p>{t("settings.guestHint")}</p></div>
            <div>
              <p>{t("settings.signInSync")}</p>
              <ButtonLink href={signInHref("/settings")} native variant="primary">{t("auth.google")}</ButtonLink>
              <DemoAccess />
            </div>
          </section>
          <AppearanceSettings />
          <InterfaceLanguageSettings />
          <InstallSettings />
          <ExtensionLink />
          <AssistantLink />
          <AccountSafety />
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
            <h1>{t("nav.settings")}</h1>
            <p>{t("settings.pages")}</p>
          </header>
          <InterfaceLanguageSettings />
          <Card as="section" aria-labelledby="settings-sign-in-title" className="settings-card" padded>
            <p className="settings-card__label">{t("settings.accountSettings")}</p>
            <h2 id="settings-sign-in-title">{t("settings.signInIntegrations")}</h2>
            <p className="settings-card__text">{t("settings.keyHint")}</p>
            <div className="settings-card__actions">
              <ButtonLink href={signInHref("/settings")} native variant="primary">{t("auth.google")}</ButtonLink>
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
      {savingLanguage && <output className="native-language-status">{t("settings.saving")}</output>}
      {languageError && <p className="native-language-error" role="alert">{t(languageError)}</p>}
      {!languageError && languages.length === 0 && (
        <p className="native-language-hint">
          {integration?.configured ? t("settings.languagesUnavailable") : t("settings.chooseHint")}
        </p>
      )}
      <p className="native-language-hint">{t(languages.some(item => item.code === nativeLanguage && item.speechOnly)
        ? "settings.unsupportedTranslation" : "settings.translationsHint")}</p>
    </div>
  );
  const keyForm = (
    <div className="settings-card__form">
      {session.id.startsWith("demo:play-") && <Notice>{t("demo.shared")}</Notice>}
      <Field
        htmlFor="deepl-key"
        label={integration?.source === "default" ? t("settings.optionalKey") : t("settings.key")}
      >
        <TextInput
          autoComplete="new-password"
          id="deepl-key"
          onChange={(event) => setKey(event.target.value)}
          placeholder={focus ? t("settings.pasteKey") :
            integration?.source === "integrations"
              ? t("settings.replacementKey")
              : integration?.source === "default"
                ? t("settings.overrideHint")
                : t("settings.pasteKey")
          }
          type="password"
          value={key}
        />
      </Field>
      <div className="settings-card__actions">
        <Button disabled={!key.trim()} loading={busy} onClick={() => void saveKey()} variant="primary">
          {integration?.source === "integrations" ? t("settings.replace") : t("settings.save")}
        </Button>
        {integration?.source === "integrations" && (
          <Button disabled={busy} onClick={() => void removeKey()} quietDanger>
            {t("settings.delete")}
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
          <header className="page-header"><h1>{t("nav.settings")}</h1></header>
          <div className="page-notices">
            {error && <Notice tone="danger">{t(error)}</Notice>}
            {notice && <Notice tone="success">{t(notice)}</Notice>}
          </div>
          <section className="settings-line settings-account" aria-labelledby="account-heading">
            <h2 id="account-heading">{t("settings.account")}</h2>
            <div>
              <p className="settings-email">{session.email}</p>
              <ButtonLink href="/progress" native size="sm">{t("progress.title")} <ArrowUpRightIcon size={16} /></ButtonLink>
              {session.id.startsWith("demo:play-") && <Notice>{t("demo.shared")}</Notice>}
            </div>
          </section>
          {session.subscriptionsVisible && <SubscriptionPanel />}
          <AppearanceSettings />
          <InterfaceLanguageSettings />
          <div className="settings-line">
            <h2>{t("tour.settings")}</h2>
            <div className="settings-tours">
              <ButtonLink href="/practice?tour=1" native>{t("tour.practice")} <ArrowUpRightIcon size={16} /></ButtonLink>
              <ButtonLink href={listenHref("figure out") + "&tour=1"} native>{t("tour.trainer")} <ArrowUpRightIcon size={16} /></ButtonLink>
            </div>
          </div>
          <InstallSettings />
          <ExtensionLink />
          <AssistantLink />
          <section className="settings-line" aria-labelledby="language-heading">
            <div><h2 id="language-heading">{t("settings.nativeLanguage")}</h2><p>{t("settings.nativePurpose")}</p></div>
            {languageField}
          </section>
          <section className="settings-line" aria-labelledby="translation-heading">
            <div>
              <h2 id="translation-heading">DeepL</h2>
              <p>{integration?.configured ? t("settings.connected") : t("settings.disconnected")}</p>
            </div>
            <div>
              <p>{integration?.source === "default" ? t("settings.betaKey") : t(sourceText)}</p>
              <details className="key-details" open={!integration?.configured}>
                <summary>{integration?.source === "integrations" ? t("settings.manageKey") : t("settings.connectKey")}</summary>
                {keyForm}
                <p>{t("settings.encrypted")}</p>
              </details>
            </div>
          </section>
          <AccountSafety />
        </main>
      </>
    );
  }

  const connectedLabel = integration?.source === "default" ? t("settings.connectedBeta") : t("settings.connected");
  return (
    <>
      <SiteNavigation
        active="settings"
        account={<SignedInSiteAccount />}
      />
      <main className="page-shell page-shell--narrow">
        <header className="page-header">
          <p className="eyebrow">Unmumble</p>
          <h1>{t("nav.settings")}</h1>
          <p className="settings-email">{session.email}</p>
          <p>{t("settings.services")}</p>
        </header>

        <div className="page-notices">
          {error && <Notice tone="danger">{t(error)}</Notice>}
          {notice && <Notice tone="success">{t(notice)}</Notice>}
        </div>

        <div className="settings-card-stack">
          {session.subscriptionsVisible && <SubscriptionPanel />}
          <InterfaceLanguageSettings />
          <Card as="section" aria-labelledby="native-language-title" className="settings-card native-language-card" padded>
            <p className="settings-card__label">{t("settings.language")}</p>
            <h2 id="native-language-title">{t("settings.nativeLabel")}</h2>
            <p className="settings-card__text">{t("settings.nativePurpose")}</p>
            {languageField}
          </Card>

          <Card as="section" aria-labelledby="deepl-title" className="settings-card" padded>
            <div className="settings-card__heading">
              <div>
                <p className="settings-card__label">{t("settings.translation")}</p>
                <h2 id="deepl-title">DeepL</h2>
                <p className="settings-card__text">{t("settings.translationHint")}</p>
              </div>
              <Badge tone={integration?.configured ? "success" : "neutral"}>
                {integration?.configured ? connectedLabel : t("settings.disconnected")}
              </Badge>
            </div>

            <p className="settings-card__source">{t(sourceText)}</p>
            {keyForm}
            <p className="settings-card__note">{t("settings.keySecurity")}</p>
          </Card>
        </div>
      </main>
    </>
  );
}
