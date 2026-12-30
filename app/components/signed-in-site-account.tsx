import { useTranslate } from "@/app/components/interface-language";
import { ButtonLink, ProgressIcon } from "@/app/components/ui";
import { SIGN_OUT_HREF } from "@/lib/client-session";

export function SignedInSiteAccount({ progressActive = false }: Readonly<{ progressActive?: boolean }>) {
  const t = useTranslate();
  return (
    <>
      <ButtonLink className="site-progress" href="/progress" native variant="ghost"
        aria-current={progressActive ? "page" : undefined} aria-label={t("progress.title")} title={t("progress.title")}>
        <ProgressIcon size={20} />
        <span>{t("progress.title")}</span>
      </ButtonLink>
      <ButtonLink className="site-signout ui-button--icon" href={SIGN_OUT_HREF} native quietDanger variant="ghost" aria-label={t("nav.signOut")} title={t("nav.signOut")}>
        <svg aria-hidden="true" width="21" height="21" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">
          <path d="M10 4H5a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h5m5-13 5 5-5 5M9 12h11" />
        </svg>
      </ButtonLink>
    </>
  );
}
