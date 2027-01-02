import { practicePath } from "@/lib/course-navigation";
import { useTranslate } from "@/app/components/interface-language";
import { GuestSignInLink } from "@/app/components/default-account-widget";
import { SiteNavigation } from "@/app/components/site-navigation";
import { ListSkeleton, Notice } from "@/app/components/ui";
import type { PhraseStatus } from "./model";
import { PracticeTabs } from "./practice-tabs";
import { GuestPreview } from "@/app/components/guest-preview";
import { saveReturnTo, type PendingSave } from "@/lib/pending-save";
import type { usePhraseSpeech } from "./use-phrase-speech";
import type { useWorkspacePreferences } from "./use-workspace-preferences";

type Props = {
  loading: boolean;
  pendingSaveItem: PendingSave | null;
  returnTo: string;
  preferences: ReturnType<typeof useWorkspacePreferences>;
  speech: ReturnType<typeof usePhraseSpeech>;
  counts: Record<PhraseStatus, number>;
  selectPracticeTab: (tab: PhraseStatus | "review") => void;
};

export function GuestPractice({ loading, pendingSaveItem, returnTo, preferences, speech, counts, selectPracticeTab }: Props) {
  const t = useTranslate();
  const { practiceTab } = preferences;
  const destination = practiceTab && new URLSearchParams(location.search).has("tab") ? practicePath(practiceTab) : returnTo;
  const loginTarget = pendingSaveItem ? saveReturnTo(pendingSaveItem) : destination;
  return (
    <>
      <SiteNavigation active="practice" practiceTab={practiceTab} focus account={
        <GuestSignInLink returnTo={loginTarget} />
      } />
      <main className="library-shell library-focus" data-surface="practice">
        <div className="library-toolbar preview-toolbar">
          <h1>{t("library.practice")}</h1>
          {!loading && <span className="preview-label">{t("preview.label")}</span>}
        </div>
        <PracticeTabs active={practiceTab ?? null} counts={counts} focus onChange={selectPracticeTab} pulseId={null} />
        {speech.failed && <Notice className="phrase-speech-error" tone="warning">{t("phrase.speechError")}</Notice>}
        {loading || !practiceTab
          ? <ListSkeleton label={t("auth.checking")} rows={3} />
          : <GuestPreview tab={practiceTab} speech={speech} pending={pendingSaveItem} returnTo={loginTarget} />}
      </main>
    </>
  );
}
