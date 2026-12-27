"use client";

import "../styles/chat.css";
import "../styles/chat-focus.css";
import { useTranslate } from "@/app/components/interface-language";
import { type ReactNode, useEffect, useState } from "react";
import { BookmarkPlusIcon, MessageIcon, TranslateIcon } from "@/app/components/ai-chat-icons";
import { ChatExamples } from "./chat-examples";
import { ChatWorkspace } from "@/app/components/ai-chat-workspace";
import { GuestSignInLink } from "@/app/components/default-account-widget";
import { SignedInSiteAccount } from "@/app/components/signed-in-site-account";
import { SiteNavigation } from "@/app/components/site-navigation";
import { Button, ButtonLink, Spinner, buttonClassName } from "@/app/components/ui";
import { accountSession, signInHref, type AccountSessionUser } from "@/lib/client-session";

function SignInCard({ returnTo }: Readonly<{ returnTo: string }>) {
  const t = useTranslate();
  return (
    <section aria-labelledby="ai-chat-sign-in-title" className="ai-chat-sign-in">
      <div className="ai-chat-sign-in-copy">
        <span aria-hidden="true" className="ai-chat-sign-in-icon"><MessageIcon /></span>
        <h2 id="ai-chat-sign-in-title">{t("auth.keepProgress")}</h2>
        <p>{t("auth.signInHint")}</p>
        <ButtonLink
          className="ai-chat-sign-in-action"
          href={signInHref(returnTo)}
          native
          pill
          size="lg"
          variant="primary"
        >
          {t("auth.google")}
        </ButtonLink>
      </div>
      <div aria-hidden="true" className="ai-chat-sign-in-preview">
        <div className="ai-chat-message user">
          <span className="ai-chat-message-role">{t("chat.you")}</span>
          <span lang="en">Teach me <b>resilient</b> with an example.</span>
        </div>
        <div className="ai-chat-message assistant">
          <span className="ai-chat-message-role">Unmumble AI</span>
          <span lang="en">
            She is a <b>resilient</b> leader: she bounces back after every setback.
          </span>
        </div>
        <div className="ai-chat-sign-in-preview-actions">
          <span className={buttonClassName({ size: "sm" })}><TranslateIcon /> {t("chat.translate")}</span>
          <span className={buttonClassName({ size: "sm", variant: "primary" })}><BookmarkPlusIcon /> {t("chat.addLearning")}</span>
        </div>
      </div>
    </section>
  );
}

function consentFor(userId: string) {
  const key = "unmumble.chatConsent.v1:" + encodeURIComponent(userId);
  return {
    hasPermission() {
      try { return localStorage.getItem(key) === "yes"; }
      catch { return false; }
    },
    remember() {
      try { localStorage.setItem(key, "yes"); }
      catch { /* Ask each time when local storage is unavailable. */ }
    },
  };
}

export function AiPracticeChat({ focus = false, askBeforeChat = false }: Readonly<{ focus?: boolean; askBeforeChat?: boolean }>) {
  const t = useTranslate();
  const [viewer, setViewer] = useState<AccountSessionUser | null>(null);
  const [sessionReady, setSessionReady] = useState(false);
  const [approved, setApproved] = useState(!askBeforeChat);
  const [returnTo, setReturnTo] = useState("/chat");

  useEffect(() => {
    let active = true;
    void accountSession().then((user) => {
      if (!active) return;
      setReturnTo(`${window.location.pathname}${window.location.search}`);
      setViewer(user);
      if (user && askBeforeChat) setApproved(consentFor(user.id).hasPermission());
      setSessionReady(true);
    });
    return () => {
      active = false;
    };
  }, [askBeforeChat]);

  let account: ReactNode;
  if (viewer) account = <SignedInSiteAccount />;
  else if (sessionReady) account = <GuestSignInLink returnTo={returnTo} />;
  else account = <span aria-live="polite" className="site-account-name">{t("auth.checking")}</span>;

  let chatState = "guest";
  if (!sessionReady) chatState = "checking";
  else if (viewer) chatState = approved ? "signed-in" : "consent";

  let content: ReactNode;
  if (!sessionReady) {
    content = (
      <div aria-live="polite" className="ai-chat-account-state" role="status">
        <Spinner />
        <span>{t("auth.checkingHint")}</span>
      </div>
    );
  } else if (viewer && !approved) {
    const accept = () => {
      consentFor(viewer.id).remember();
      setApproved(true);
    };
    content = <section className="chat-consent" aria-labelledby="consent-title">
      <h2 id="consent-title">{t("consent.chatTitle")}</h2>
      <p>{t("consent.chatText")}</p>
      <a href="/privacy">{t("legal.privacy")}</a>
      <div>
        <Button onClick={accept} variant="primary">{t("consent.chatAction")}</Button>
        <ButtonLink native variant="ghost" href="/">{t("chat.cancel")}</ButtonLink>
      </div>
    </section>;
  } else if (viewer) {
    content = <ChatWorkspace />;
  } else {
    content = focus ? <ChatExamples returnTo={returnTo} /> : <SignInCard returnTo={returnTo} />;
  }

  return (
    <>
      <SiteNavigation active="chat" account={account} focus={focus} />
      <main className="ai-chat-shell" data-chat-state={chatState}>
        {focus ? (
          <h1 className={viewer ? "sr-only" : "chat-heading"}>{t("chat.title")}</h1>
        ) : (
          <section className="ai-chat-intro" aria-labelledby="ai-chat-title">
            <div>
              <p className="ai-chat-kicker">{t("chat.practice")}</p>
              <h1 id="ai-chat-title">{t("chat.intro")}</h1>
            </div>
            <p>{t("chat.introHint")}</p>
          </section>
        )}
        {content}
      </main>
    </>
  );
}
