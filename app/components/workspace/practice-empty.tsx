import { clientLanguage, languages } from "@/lib/learning-language";
import { useTranslate } from "@/app/components/interface-language";
import { Button, ButtonLink, ChevronRightIcon, EmptyState } from "@/app/components/ui";
import { practiceTabs, type PhraseStatus } from "./model";

function FirstPractice({ catalog }: Readonly<{ catalog: boolean }>) {
  const t = useTranslate();
  if (!catalog) return <EmptyState className="practice-start" title={t("practice.first")} description={t("practice.firstCustom")} />;
  return (
    <EmptyState
      className="practice-start"
      title={t("practice.first")}
      description={t("practice.firstHint")}
      action={(
        <ButtonLink native href="/library" variant="soft">
          {t("home.browse")} <ChevronRightIcon size={16} />
        </ButtonLink>
      )}
    />
  );
}

export function PracticeEmpty({
  active, hasPhrases, hasToLearn, filtered, search, onReset, onTabChange,
}: Readonly<{
  active: PhraseStatus;
  hasPhrases: boolean;
  hasToLearn: boolean;
  filtered: boolean;
  search: string;
  onReset: () => void;
  onTabChange: (tab: PhraseStatus) => void;
}>) {
  const t = useTranslate();
  const catalog = languages[clientLanguage()].catalog;
  if (!hasPhrases && !filtered) {
    return <FirstPractice catalog={catalog} />;
  }

  if (filtered || search.trim()) {
    const queue = practiceTabs.find((tab) => tab.id === active);
    return (
      <EmptyState
        title={t("practice.noMatches", { queue: t(queue?.label ?? "") })}
        description={search.trim() ? t("practice.saveHint") : undefined}
        action={filtered ? <Button onClick={onReset} variant="soft">{t("library.reset")}</Button> : undefined}
      />
    );
  }

  const browse = catalog && <ButtonLink native href="/library" variant="soft">{t("home.browse")}</ButtonLink>;
  if (active === "to_learn") {
    return <EmptyState title={t("practice.add")} description={t(catalog ? "practice.typeHint" : "practice.firstCustom")} action={browse} />;
  }

  if (active === "learning_now") {
    return (
      <EmptyState
        title={t("practice.ready")}
        action={hasToLearn
          ? <Button onClick={() => onTabChange("to_learn")} variant="soft">{t("practice.choose")}</Button>
          : browse}
      />
    );
  }

  return <EmptyState title={t("practice.noLearned")} description={t("practice.markHint")} />;
}
