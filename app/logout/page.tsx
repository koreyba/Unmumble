"use client";

import { useTranslate } from "@/app/components/interface-language";
import { use, useEffect, useRef, useState } from "react";
import { SiteNavigation } from "@/app/components/site-navigation";
import { Button, ButtonLink, Spinner } from "@/app/components/ui";
import { isFocusView, type ViewPageProps } from "@/app/components/focus-view";
import { completeSignOut } from "@/lib/client-session";

export default function LogoutPage({ searchParams }: ViewPageProps) {
  const t = useTranslate();
  const focus = isFocusView(use(searchParams).view);
  const started = useRef(false);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    if (started.current) return;
    started.current = true;
    void completeSignOut().then((completed) => {
      if (!completed) setFailed(true);
    });
  }, []);

  const destination = focus ? t("Returning to the home page…") : t("You will return to the library in a moment.");
  return (
    <>
      {focus ? <SiteNavigation active="home" account={null} focus /> : <SiteNavigation active="library" account={null} />}
      <main className="page-shell page-shell--narrow logout-page">
        <header className="page-header" role="status">
          <p className="eyebrow">{t("Account")}</p>
          <h1>{failed ? t("Could not sign out") : <>{t("Signing you out")} <Spinner /></>}</h1>
          <p>
            {failed
              ? t("Your Unmumble session could not be revoked. Retry, or return to the site without signing out.")
              : destination}
          </p>
        </header>
        {failed && (
          <div className="page-actions">
            <Button onClick={() => window.location.reload()} variant="primary">{t("Retry")}</Button>
            <ButtonLink native={focus} href="/library">{t("Return to Library")}</ButtonLink>
          </div>
        )}
      </main>
    </>
  );
}
