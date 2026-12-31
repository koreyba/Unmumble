import type { ReactNode } from "react";
import { SubscriptionPanel } from "@/app/components/subscription-panel";
import { InterfaceLanguageSettings, useTranslate } from "@/app/components/interface-language";
import { GuestSignInLink } from "@/app/components/default-account-widget";
import { SignedInSiteAccount } from "@/app/components/signed-in-site-account";
import { SiteNavigation } from "@/app/components/site-navigation";
import { ButtonLink, Card } from "@/app/components/ui";
import { signInHref, type AccountSessionUser } from "@/lib/client-session";
import { AccountName, SignOutLink } from "./account-section";

export function ClassicGuestSettings() {
  const t = useTranslate();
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

type ClassicSettingsProps = Readonly<{
  session: AccountSessionUser;
  keyFeedback: ReactNode;
  children: ReactNode;
}>;

export function ClassicSettings({ session, keyFeedback, children }: ClassicSettingsProps) {
  const t = useTranslate();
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
          <AccountName accountId={session.id} padded />
          {session.subscriptionsVisible && <SubscriptionPanel />}
          <InterfaceLanguageSettings />
          {children}
        </div>
      </main>
    </>
  );
}
