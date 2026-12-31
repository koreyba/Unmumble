import { SubscriptionPanel } from "@/app/components/subscription-panel";
import { useTranslate } from "@/app/components/interface-language";
import { AccountSafety, DemoAccess } from "@/app/components/account-safety";
import { PreferredName } from "@/app/components/preferred-name";
import { ButtonLink, Card, ChevronRightIcon, Notice, ProfileIcon, ProgressIcon } from "@/app/components/ui";
import { SIGN_OUT_HREF, signInHref, type AccountSessionUser } from "@/lib/client-session";

export function SharedDemoNotice({ accountId }: Readonly<{ accountId: string }>) {
  const t = useTranslate();
  return accountId.startsWith("demo:play-") ? <Notice>{t("demo.shared")}</Notice> : null;
}

export function AccountName({ accountId, padded }: Readonly<{ accountId: string; padded?: boolean }>) {
  if (accountId.startsWith("demo:")) return null;
  const name = <PreferredName key={accountId} accountId={accountId} />;
  return padded ? <Card padded>{name}</Card> : name;
}

export function SignOutLink() {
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

export function AccountSection({ session }: Readonly<{ session: AccountSessionUser | null }>) {
  const t = useTranslate();
  return (
    <Card as="section" className="settings-account" aria-labelledby={session ? "account-heading" : "guest-account"}>
      {session ? (
        <>
          <div className="settings-account-heading">
            <h2 id="account-heading"><ProfileIcon />{t("settings.account")}</h2>
            <SignOutLink />
          </div>
          <p className="settings-email">{session.email}</p>
          <AccountName accountId={session.id} />
          <SharedDemoNotice accountId={session.id} />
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
  );
}
