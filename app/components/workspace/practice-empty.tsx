import { useTranslate } from "@/app/components/interface-language";
import type { ReactNode } from "react";
import { Button, ButtonLink, EmptyState } from "@/app/components/ui";
import { CatalogGroup } from "./catalog-group";
import { practiceTabs, type Phrase, type PhraseStatus } from "./model";

export function PracticeEmpty({
  active, counts, filtered, search, phrases, renderRow, onReset, onTabChange,
}: Readonly<{
  active: PhraseStatus;
  counts: Record<PhraseStatus, number>;
  filtered: boolean;
  search: string;
  phrases: Phrase[];
  renderRow: (phrase: Phrase) => ReactNode;
  onReset: () => void;
  onTabChange: (tab: PhraseStatus) => void;
}>) {
  const t = useTranslate();
  if (filtered || search.trim()) {
    const queue = practiceTabs.find((tab) => tab.id === active);
    return (
      <EmptyState
        title={`No matches in ${queue?.label}`}
        description={search.trim() ? t("Use + to save a new phrase.") : undefined}
        action={filtered ? <Button onClick={onReset} variant="soft">{t("Reset filters")}</Button> : undefined}
      />
    );
  }

  const browse = <ButtonLink native href="/library" variant="soft">{t("Browse Library")}</ButtonLink>;
  if (active === "to_learn") {
    if (!counts.learning_now && !counts.learnt) {
      const suggestions = phrases.filter((phrase) => phrase.analysis?.kind === "stack").slice(0, 4);
      if (suggestions.length) {
        return (
          <CatalogGroup
            count={suggestions.length}
            help={null}
            helpOpen={false}
            hint={t("Press play to listen or + to save.")}
            title={t("Pick your first phrase")}
          >
            {suggestions.map(renderRow)}
          </CatalogGroup>
        );
      }
    }
    return <EmptyState title={t("Add a phrase to practice")} description={t("Type one above or pick one from the Library.")} action={browse} />;
  }

  if (active === "learning_now") {
    return (
      <EmptyState
        title={t("Ready to practice?")}
        action={counts.to_learn
          ? <Button onClick={() => onTabChange("to_learn")} variant="soft">{t("Choose from To Learn")}</Button>
          : browse}
      />
    );
  }

  return <EmptyState title={t("No learned phrases yet")} description={t("Mark a phrase as learned in Learning Now to see it here.")} />;
}
