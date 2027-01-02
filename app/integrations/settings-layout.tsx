import { clientLanguage, languages } from "@/lib/learning-language";
import type { ReactNode } from "react";
import { InterfaceLanguageSettings, useTranslate } from "@/app/components/interface-language";
import { AppearanceSettings } from "@/app/components/appearance-settings";
import { GuestSignInLink } from "@/app/components/default-account-widget";
import { SignedInSiteAccount } from "@/app/components/signed-in-site-account";
import { SiteNavigation } from "@/app/components/site-navigation";
import { Card, ChevronRightIcon, GlobeIcon, Skeleton } from "@/app/components/ui";
import type { AccountSessionUser } from "@/lib/client-session";
import { AccountSection } from "./account-section";
import { SpeechSettings } from "@/app/components/chat-audio/settings";
import { SettingsTools } from "./settings-tools";

export function LoadingSettings({ focus }: Readonly<{ focus: boolean }>) {
  const t = useTranslate();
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

export function SettingsLayout({ session, children }: Readonly<{ session: AccountSessionUser | null; children?: ReactNode }>) {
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
            {session && !session.id.startsWith("demo:") && (
              <Card interactive>
                <a className="settings-section-link" href="/settings?section=chat">
                  {t("chatSettings.title")} <ChevronRightIcon />
                </a>
              </Card>
            )}
            <AppearanceSettings />
            {session && languages[clientLanguage()].chatAudio && <SpeechSettings accountId={session.id} key={session.id} />}
            {typeof window !== "undefined" && window.unmumbleReminders && !session?.id.startsWith("demo:") && (
              <Card interactive>
                <a className="settings-section-link" href="/settings?section=notifications">
                  {t("reminder.title")} <ChevronRightIcon />
                </a>
              </Card>
            )}
          </div>
          <div className="settings-column">
            <AccountSection session={session} />
            {session && <SettingsTools signedIn />}
          </div>
          {!session && <SettingsTools signedIn={false} />}
        </div>
      </main>
    </>
  );
}
