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

  const destination = focus ? t("auth.redirectHome") : t("auth.redirectLibrary");
  return (
    <>
      {focus ? <SiteNavigation active="home" account={null} focus /> : <SiteNavigation active="library" account={null} />}
      <main className="page-shell page-shell--narrow logout-page">
        <header className="page-header" role="status">
          <p className="eyebrow">{t("settings.account")}</p>
          <h1>{failed ? t("auth.signOutError") : <>{t("auth.signingOut")} <Spinner /></>}</h1>
          <p>
            {failed
              ? t("auth.sessionError")
              : destination}
          </p>
        </header>
        {failed && (
          <div className="page-actions">
            <Button onClick={() => window.location.reload()} variant="primary">{t("chat.retry")}</Button>
            <ButtonLink native={focus} href="/library">{t("auth.returnLibrary")}</ButtonLink>
          </div>
        )}
      </main>
    </>
  );
}
