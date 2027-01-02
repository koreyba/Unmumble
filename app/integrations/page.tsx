"use client";

import { LearningLanguage } from "@/app/components/learning-language";

import { use, useEffect, useState } from "react";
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
  const focus = isFocusView(view);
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

  if (loading) return <LoadingSettings focus={focus} />;
  if (!session) return focus ? <SettingsLayout session={null} /> : <ClassicGuestSettings />;
  if (customizeChat && !session.id.startsWith("demo:")) {
    return <ChatSettings key={session.id} accountId={session.id} />;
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
  return focus
    ? <SettingsLayout session={session}>{controls}</SettingsLayout>
    : <ClassicSettings session={session} keyFeedback={keyFeedback}>{controls}</ClassicSettings>;
}
