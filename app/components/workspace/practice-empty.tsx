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
        title={t("practice.noMatches", { queue: t(queue?.label ?? "") })}
        description={search.trim() ? t("practice.saveHint") : undefined}
        action={filtered ? <Button onClick={onReset} variant="soft">{t("library.reset")}</Button> : undefined}
      />
    );
  }

  const browse = <ButtonLink native href="/library" variant="soft">{t("home.browse")}</ButtonLink>;
  if (active !== "learnt" && !counts.to_learn && !counts.learning_now && !counts.learnt) {
    const suggestions = phrases.filter((phrase) => phrase.analysis?.kind === "stack").slice(0, 4);
    if (suggestions.length) {
      return (
        <CatalogGroup
          count={suggestions.length}
          help={null}
          helpOpen={false}
          hint={t("practice.playHint")}
          title={t("practice.first")}
        >
          {suggestions.map(renderRow)}
        </CatalogGroup>
      );
    }
  }
  if (active === "to_learn") {
    return <EmptyState title={t("practice.add")} description={t("practice.typeHint")} action={browse} />;
  }

  if (active === "learning_now") {
    return (
      <EmptyState
        title={t("practice.ready")}
        action={counts.to_learn
          ? <Button onClick={() => onTabChange("to_learn")} variant="soft">{t("practice.choose")}</Button>
          : browse}
      />
    );
  }

  return <EmptyState title={t("practice.noLearned")} description={t("practice.markHint")} />;
}
