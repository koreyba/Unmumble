"use client";

import { use, useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { SubscriptionPanel } from "@/app/components/subscription-panel";
import { InstallSettings } from "@/app/components/install-app";
import { InterfaceLanguageSettings, useTranslate } from "@/app/components/interface-language";
import { AppearanceSettings } from "@/app/components/appearance-settings";
import { AccountSafety, DemoAccess } from "@/app/components/account-safety";
import { PreferredName } from "@/app/components/preferred-name";
import { isFocusView, listenHref, type ViewPageProps } from "@/app/components/focus-view";
import { GuestSignInLink } from "@/app/components/default-account-widget";
import { SignedInSiteAccount } from "@/app/components/signed-in-site-account";
import { NativeLanguageCombobox, type NativeLanguageOption } from "@/app/components/native-language-combobox";
import { SiteNavigation } from "@/app/components/site-navigation";
import {
  AppsIcon, Badge, Button, ButtonLink, Card, CheckIcon, ChevronRightIcon, Field, GlobeIcon,
  Notice, PlayIcon, ProfileIcon, ProgressIcon, Skeleton, TextInput,
} from "@/app/components/ui";
import {
  accountSession,
  SIGN_OUT_HREF,
  signInHref,
  type AccountSessionUser,
} from "@/lib/client-session";

function SettingsTools({ signedIn }: Readonly<{ signedIn: boolean }>) {
  const t = useTranslate();
  return (
    <Card as="section" aria-labelledby="tools-heading" className="settings-tools">
      <h2 id="tools-heading"><AppsIcon />{t("settings.tools")}</h2>
      <InstallSettings />
      <a className="settings-guide" href="/extension" aria-labelledby="extension-label" aria-describedby="extension-description">
        <span>
          <strong id="extension-label">{t("home.chrome")}</strong>
          <span id="extension-description">{t("extension.settingsHint")}</span>
        </span>
        <ChevronRightIcon size={16} />
      </a>
      <a className="settings-guide" href="/ai" aria-labelledby="assistant-label" aria-describedby="assistant-description">
        <span>
          <strong id="assistant-label">{t("connect.link")}</strong>
          <span id="assistant-description">{t("home.assistantDescription")}</span>
        </span>
        <ChevronRightIcon size={16} />
      </a>
      {signedIn && (
        <section className="settings-tours" aria-labelledby="tours-heading">
          <h3 id="tours-heading">{t("tour.settings")}</h3>
          <div className="settings-card__actions">
            <ButtonLink href="/practice?tour=1" native><PlayIcon size={15} />{t("tour.practice")}</ButtonLink>
            <ButtonLink href={listenHref("figure out") + "&tour=1"} native><PlayIcon size={15} />{t("tour.trainer")}</ButtonLink>
          </div>
        </section>
      )}
    </Card>
  );
}

function SignOutLink() {
  const t = useTranslate();
  return (
    <ButtonLink native href={SIGN_OUT_HREF} size="sm" pill className="settings-signout">
      <svg aria-hidden="true" width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">
        <path d="M10 4H5a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h5m5-13 5 5-5 5M9 12h11" />
      </svg>
      {t("nav.signOut")}
    </ButtonLink>
  );
}

function SettingsLayout({ session, children }: Readonly<{ session: AccountSessionUser | null; children?: ReactNode }>) {
  const t = useTranslate();
  return (
    <>
      <SiteNavigation active="settings" focus account={session ? <SignedInSiteAccount /> : <GuestSignInLink returnTo="/settings" />} />
      <main className="page-shell preferences">
        <header className="page-header"><h1>{t("nav.settings")}</h1></header>
        <div className="settings-grid">
          <div className="settings-column">
            <Card as={session ? "section" : "div"} aria-labelledby={session ? "languages-heading" : undefined}>
              {session && <h2 id="languages-heading"><GlobeIcon />{t("settings.languages")}</h2>}
              <InterfaceLanguageSettings grouped={Boolean(session)} />
              {children}
            </Card>
            <AppearanceSettings />
          </div>
          <div className="settings-column">
            <Card as="section" className="settings-account" aria-labelledby={session ? "account-heading" : "guest-account"}>
              {session ? (
                <>
                  <div className="settings-account-heading">
                    <h2 id="account-heading"><ProfileIcon />{t("settings.account")}</h2>
                    <SignOutLink />
                  </div>
                  <p className="settings-email">{session.email}</p>
                  {!session.id.startsWith("demo:") && <PreferredName key={session.id} accountId={session.id} />}
                  {session.id.startsWith("demo:play-") && <Notice>{t("demo.shared")}</Notice>}
                  <a className="settings-progress" href="/progress">
                    <ProgressIcon />{t("progress.title")}<ChevronRightIcon size={16} />
                  </a>
                  {session.subscriptionsVisible && <SubscriptionPanel nested />}
                </>
              ) : (
                <>
                  <h2 id="guest-account"><ProfileIcon />{t("settings.guestAccount")}</h2>
                  <p>{t("settings.signInSync")}</p>
                  <ButtonLink href={signInHref("/settings")} native variant="primary">{t("auth.google")}</ButtonLink>
                  <DemoAccess />
                </>
              )}
              <AccountSafety />
            </Card>
            {session && <SettingsTools signedIn />}
          </div>
          {!session && <SettingsTools signedIn={false} />}
        </div>
      </main>
    </>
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
  const [languageSaved, setLanguageSaved] = useState(false);
  const [languageError, setLanguageError] = useState("");
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [keyError, setKeyError] = useState("");
  const [keyNotice, setKeyNotice] = useState("");

  const keyResult = useRef<HTMLDivElement>(null);
  const keySummary = useRef<HTMLElement>(null);
  const keyAction = useRef(false);

  useEffect(() => {
    if (!languageSaved) return;
    const timeout = window.setTimeout(() => setLanguageSaved(false), 4000);
    return () => window.clearTimeout(timeout);
  }, [languageSaved]);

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
        setKeyError(reason instanceof Error ? reason.message : "Could not check integrations.");
      } finally {
        setLoading(false);
      }
    })();
  }, [loadStatus, loadLanguages]);

  // Disabling or removing the submit button can leave keyboard focus on the document.
  useEffect(() => {
    if (!keyAction.current || !(keyError || keyNotice)) return;
    keyAction.current = false;
    if (document.activeElement === document.body) keySummary.current?.focus({ preventScroll: true });
    keyResult.current?.scrollIntoView({ block: "nearest" });
  }, [keyError, keyNotice]);

  async function saveLanguage(code: string) {
    if (code === nativeLanguage) return;
    setSavingLanguage(true);
    setLanguageError("");
    setLanguageSaved(false);
    try {
      const response = await fetch("/api/settings/native-language", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ nativeLanguage: code }),
      });
      const data = await response.json() as LanguageResponse;
      if (!response.ok) throw new Error(data.error || "Could not save native language.");
      setNativeLanguage(data.nativeLanguage || code);
      setLanguageSaved(true);
    } catch (reason) {
      setLanguageError(reason instanceof Error ? reason.message : "Could not save native language.");
    } finally {
      setSavingLanguage(false);
    }
  }

  async function saveKey() {
    if (!key.trim()) return;
    keyAction.current = true;
    setBusy(true);
    setKeyError("");
    setKeyNotice("");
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
      setKeyNotice("settings.savedKey");
      await loadLanguages().catch((reason) => {
        setLanguages([]);
        setLanguageError(reason instanceof Error ? reason.message : "Could not load available languages.");
      });
    } catch (reason) {
      setKeyError(reason instanceof Error ? reason.message : "Could not save the API key.");
    } finally {
      setBusy(false);
    }
  }

  async function removeKey() {
    keyAction.current = true;
    setBusy(true);
    setKeyError("");
    setKeyNotice("");
    try {
      const response = await fetch("/api/integrations?provider=deepl", { method: "DELETE" });
      const data = await response.json() as IntegrationsResponse & { error?: string };
      if (!response.ok) throw new Error(data.error || "Could not delete the API key.");
      setKey("");
      const updated = data.integrations?.[0];
      setIntegration((current) => current
        ? {
            ...current,
            configured: updated?.configured ?? false,
            source: updated?.source ?? null,
          }
        : null);
      setKeyNotice(
        updated?.source === "default"
          ? "settings.removedKey"
          : "settings.deletedKey"
      );
      await loadLanguages().catch((reason) => {
        setLanguages([]);
        setLanguageError(reason instanceof Error ? reason.message : "Could not load available languages.");
      });
    } catch (reason) {
      setKeyError(reason instanceof Error ? reason.message : "Could not delete the API key.");
    } finally {
      setBusy(false);
    }
  }

  const sourceText = integration?.source === "integrations"
    ? "settings.accountKey"
    : integration?.source === "default"
      ? "settings.defaultKey"
      : "settings.noKey";

  if (loading) {
    return (
      <>
        <SiteNavigation active="settings" focus={focus} account={<span aria-live="polite" className="site-account-name">{t("auth.checking")}</span>} />
        <main className={focus ? "page-shell preferences" : "page-shell page-shell--narrow"}>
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

  if (!session) {
    if (focus) return <SettingsLayout session={null} />;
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

  const speechOnly = languages.some(item => item.code === nativeLanguage && item.speechOnly);
  const languageField = (
    <div className="native-language-field">
      <NativeLanguageCombobox
        describedBy={focus ? "native-purpose native-hint" : "native-hint"}
        disabled={savingLanguage || busy || languages.length === 0}
        languages={languages}
        onSelect={(code) => void saveLanguage(code)}
        value={nativeLanguage}
      />
      {savingLanguage && <output className="native-language-status">{t("settings.saving")}</output>}
      {languageSaved && !languageError && (
        <output className="settings-saved"><CheckIcon size={16} />{t("settings.savedLanguage")}</output>
      )}
      {languageError && <p className="native-language-error" role="alert">{t(languageError)}</p>}
      {!languageError && languages.length === 0 && (
        <p className="native-language-hint">
          {integration?.configured ? t("settings.languagesUnavailable") : t("settings.chooseHint")}
        </p>
      )}
      <p id="native-hint" className="native-language-hint">
        {t(speechOnly ? "settings.unsupportedTranslation" : "settings.translationsHint")}
      </p>
    </div>
  );
  const keyForm = (
    <form className="settings-card__form" onSubmit={event => {
      event.preventDefault();
      if (!busy && !savingLanguage) void saveKey();
    }}>
      {session.id.startsWith("demo:play-") && <Notice>{t("demo.shared")}</Notice>}
      <Field
        htmlFor="deepl-key"
        label={integration?.source === "default" ? t("settings.optionalKey") : t("settings.key")}
      >
        <TextInput
          autoComplete="new-password"
          id="deepl-key"
          disabled={busy}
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
        <Button disabled={savingLanguage || !key.trim()} loading={busy} type="submit" variant="primary">
          {integration?.source === "integrations" ? t("settings.replace") : t("settings.save")}
        </Button>
        {integration?.source === "integrations" && (
          <Button disabled={busy || savingLanguage} onClick={() => void removeKey()} quietDanger>
            {t("settings.delete")}
          </Button>
        )}
      </div>
    </form>
  );
  const keyFeedback = (keyError || keyNotice) && (
    <div ref={keyResult} className="settings-key-result">
      {keyError && <Notice tone="danger">{t(keyError)}</Notice>}
      {keyNotice && <Notice tone="success">{t(keyNotice)}</Notice>}
    </div>
  );
  if (focus) {
    return (
      <SettingsLayout session={session}>
        <section className="settings-line" aria-labelledby="language-heading">
          <div>
            <h3 id="language-heading">{t("settings.nativeLanguage")}</h3>
            <p id="native-purpose">{t(speechOnly ? "settings.speechOnly" : "settings.nativePurpose")}</p>
          </div>
          {languageField}
        </section>
        <section className="settings-translation" aria-labelledby="translation-heading">
          <div className="settings-provider">
            <h3 id="translation-heading">DeepL</h3>
            <Badge tone={integration?.configured ? "success" : "neutral"}>
              {integration?.configured ? t("settings.connected") : t("settings.disconnected")}
            </Badge>
          </div>
          <p>{integration?.source === "default" ? t("settings.betaKey") : t(sourceText)}</p>
          <details className="key-details" open={!integration?.configured}
            onToggle={event => {
              if (event.currentTarget.open && integration?.configured) {
                event.currentTarget.scrollIntoView({ block: "nearest" });
              }
            }}
          >
            <summary ref={keySummary}>
              {integration?.source === "integrations" ? t("settings.manageKey") : t("settings.connectKey")}
            </summary>
            {keyForm}
            <p>{t("settings.encrypted")}</p>
          </details>
          {keyFeedback}
        </section>
      </SettingsLayout>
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
          <SignOutLink />
        </header>

        <div className="page-notices">{keyFeedback}</div>

        <div className="settings-card-stack">
          {!session.id.startsWith("demo:") && <Card padded><PreferredName key={session.id} accountId={session.id} /></Card>}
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
