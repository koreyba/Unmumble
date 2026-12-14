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
  if (filtered || search.trim()) {
    const queue = practiceTabs.find((tab) => tab.id === active);
    return (
      <EmptyState
        title={`No matches in ${queue?.label}`}
        description={search.trim() ? "Use + to save a new phrase." : undefined}
        action={filtered ? <Button onClick={onReset} variant="soft">Reset filters</Button> : undefined}
      />
    );
  }

  const browse = <ButtonLink native href="/library?view=focus" variant="soft">Browse Library</ButtonLink>;
  if (active === "to_learn") {
    if (!counts.learning_now && !counts.learnt) {
      const suggestions = phrases.filter((phrase) => phrase.analysis?.kind === "stack").slice(0, 4);
      if (suggestions.length) {
        return (
          <CatalogGroup
            count={suggestions.length}
            help={null}
            helpOpen={false}
            hint="Press play to listen or + to save."
            title="Pick your first phrase"
          >
            {suggestions.map(renderRow)}
          </CatalogGroup>
        );
      }
    }
    return <EmptyState title="Add a phrase to practice" description="Type one above or pick one from the Library." action={browse} />;
  }

  if (active === "learning_now") {
    return (
      <EmptyState
        title="Ready to practice?"
        action={counts.to_learn
          ? <Button onClick={() => onTabChange("to_learn")} variant="soft">Choose from To Learn</Button>
          : browse}
      />
    );
  }

  return <EmptyState title="No learned phrases yet" description="Mark a phrase as learned in Learning Now to see it here." />;
}
