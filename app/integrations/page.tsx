"use client";

import { use, useEffect, useState, type ReactNode } from "react";
import { GuestSignInLink } from "@/app/components/default-account-widget";
import { useTranslate } from "@/app/components/interface-language";
import { LearningLanguage } from "@/app/components/learning-language";
import { SignedInSiteAccount } from "@/app/components/signed-in-site-account";
import { SiteNavigation } from "@/app/components/site-navigation";
import { isFocusView, type ViewPageProps } from "@/app/components/focus-view";
import { accountSession, type AccountSessionUser } from "@/lib/client-session";
import { ClassicGuestSettings, ClassicSettings } from "./classic-settings";
import { ChatSettings } from "./chat-settings";
import { DeepLSection, KeyFeedback } from "./deepl-section";
import { NativeLanguageSection } from "./native-language-section";
import { LoadingSettings, SettingsLayout } from "./settings-layout";
import { useDeepLKey } from "./use-deepl-key";
import { useNativeLanguage } from "./use-native-language";

export default function IntegrationsPage({ searchParams }: ViewPageProps) {
  const { view, section } = use(searchParams);
  const t = useTranslate();
  const focus = isFocusView(view);
  const [chatSaving, setChatSaving] = useState(false);
  const customizeChat = section === "chat";
  const [session, setSession] = useState<AccountSessionUser | null>(null);
  const [loading, setLoading] = useState(true);
  const { loadLanguages, refreshLanguages, field } = useNativeLanguage();
  const { loadStatus, reportStatusError, form, feedback } = useDeepLKey(refreshLanguages);

  useEffect(() => {
    void (async () => {
      try {
        const currentSession = await accountSession();
        setSession(currentSession);
        if (currentSession && (!customizeChat || currentSession.id.startsWith("demo:"))) {
          await Promise.all([loadStatus(), loadLanguages()]);
        }
      } catch (reason) {
        reportStatusError(reason);
      } finally {
        setLoading(false);
      }
    })();
  }, [customizeChat, loadStatus, loadLanguages, reportStatusError]);

  // Keep the header mounted while the session and preferences resolve.
  // Remounting it closes the picker and loses the learner's keyboard focus.
  function page(content: ReactNode) {
    let account = session ? <SignedInSiteAccount /> : <GuestSignInLink returnTo="/settings" />;
    if (loading) account = <span aria-live="polite" className="site-account-name">{t("auth.checking")}</span>;
    return <>
      <SiteNavigation active="settings" focus={focus} account={account} disableCourseSwitch={chatSaving} />
      {content}
    </>;
  }

  if (loading) return page(<LoadingSettings focus={focus} />);
  if (!session) return page(focus ? <SettingsLayout session={null} /> : <ClassicGuestSettings />);
  if (customizeChat && !session.id.startsWith("demo:")) {
    return page(<ChatSettings key={session.id} accountId={session.id} onSaving={setChatSaving} />);
  }

  const keyFeedback = <KeyFeedback {...feedback} />;
  const controls = (
    <>
      <LearningLanguage />
      <NativeLanguageSection
        focus={focus}
        field={field}
        busy={form.busy}
        configured={Boolean(form.integration?.configured)}
      />
      <DeepLSection
        focus={focus}
        accountId={session.id}
        savingLanguage={field.savingLanguage}
        form={form}
        keyFeedback={keyFeedback}
      />
    </>
  );
  return page(focus
    ? <SettingsLayout session={session}>{controls}</SettingsLayout>
    : <ClassicSettings session={session} keyFeedback={keyFeedback}>{controls}</ClassicSettings>);
}
