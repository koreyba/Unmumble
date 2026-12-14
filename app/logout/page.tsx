"use client";

import { use, useEffect, useRef, useState } from "react";
import { SiteNavigation } from "@/app/components/site-navigation";
import { Button, ButtonLink, Spinner } from "@/app/components/ui";
import { viewHref, type ViewPageProps } from "@/app/components/focus-view";
import { completeSignOut } from "@/lib/client-session";

export default function LogoutPage({ searchParams }: ViewPageProps) {
  const focus = use(searchParams).view === "focus";
  const started = useRef(false);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    if (started.current) return;
    started.current = true;
    const signOut = focus
      ? completeSignOut(fetch, (target) => window.location.replace(viewHref(target, true)))
      : completeSignOut();
    void signOut.then((completed) => {
      if (!completed) setFailed(true);
    });
  }, [focus]);

  return (
    <>
      {focus ? <SiteNavigation active="home" account={null} focus /> : <SiteNavigation active="library" account={null} />}
      <main className="page-shell page-shell--narrow logout-page">
        <header className="page-header" role="status">
          <p className="eyebrow">Account</p>
          <h1>{failed ? "Could not sign out" : <>Signing you out <Spinner /></>}</h1>
          <p>
            {failed
              ? "Your Unmumble session could not be revoked. Retry, or return to the site without signing out."
              : focus ? "Returning to the home page…" : "You will return to the library in a moment."}
          </p>
        </header>
        {failed && (
          <div className="page-actions">
            <Button onClick={() => window.location.reload()} variant="primary">Retry</Button>
            <ButtonLink native={focus} href={viewHref("/library", focus)}>Return to Library</ButtonLink>
          </div>
        )}
      </main>
    </>
  );
}
