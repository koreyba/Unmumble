"use client";

import { useTranslate } from "@/app/components/interface-language";
import { useLearningCode } from "@/app/components/learning-language";
import { useEffect, useState } from "react";
import { accountSession, signInHref, type AccountSessionUser } from "@/lib/client-session";
import { ButtonLink } from "@/app/components/ui";
import { SignedInSiteAccount } from "@/app/components/signed-in-site-account";
import type { SiteSection } from "@/app/components/site-navigation";

export function DefaultAccountWidget({ active }: Readonly<{ active: SiteSection }>) {
  const [user, setUser] = useState<AccountSessionUser | null>(null);

  useEffect(() => {
    let activeEffect = true;
    void accountSession().then((sessionUser) => {
      if (!activeEffect) return;
      setUser(sessionUser);
    });
    return () => {
      activeEffect = false;
    };
  }, []);

  if (user) {
    return <SignedInSiteAccount />;
  }

  const returnTo = active === "home" ? "/" : `/${active}`;
  return <GuestSignInLink returnTo={returnTo} />;
}

/**
 * The guest call to action. In the navigation bar the label shortens to "Sign in" on phones
 * (the accessible name stays "Sign in with Google"); pass `abbreviate={false}` where there is room.
 */
export function GuestSignInLink({ returnTo, abbreviate = true }: Readonly<{ returnTo: string; abbreviate?: boolean }>) {
  const t = useTranslate();
  const study = useLearningCode();
  return (
    <ButtonLink
      aria-label={abbreviate ? t("auth.google") : undefined}
      className="site-account-link"
      href={signInHref(returnTo, study)}
      native
      size="sm"
    >
      {abbreviate ? (
        <>
          <span className="site-signin-full">{t("auth.google")}</span>
          <span aria-hidden="true" className="site-signin-short">{t("chat.signIn")}</span>
        </>
      ) : t("auth.google")}
    </ButtonLink>
  );
}
