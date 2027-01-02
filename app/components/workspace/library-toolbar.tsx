import { useTranslate } from "@/app/components/interface-language";
import type { ReactNode } from "react";
import { PRACTICE_FORMATS, type ConnectedSpeechMechanism, type PracticeFormat } from "@/lib/catalog/connected-speech-catalog";
import { Button, Chip, SearchField, SearchIcon, SelectInput } from "@/app/components/ui";
import { mechanismChips } from "./filter-panel";
import { practiceFormatTabs, type PhraseSort } from "./model";

const shortFormat: Record<PracticeFormat, string> = {
  atom: "format.shortOne",
  lexicon: "format.shortCommon",
  stack: "format.real",
};

/** Library search and filters. The preview keeps formats visible at every width. */
export function LibraryToolbar({
  focus,
  connectedSpeech,
  search,
  onSearchChange,
  sort,
  sortOptions,
  onSortChange,
  filterButton,
  format,
  selectedMechanisms,
  onToggleMechanism,
  onClearAll,
}: Readonly<{
  connectedSpeech: boolean;
  focus?: {
    counts: Record<PracticeFormat, number>;
    onFormatChange: (format: PracticeFormat) => void;
  };
  search: string;
  onSearchChange: (value: string) => void;
  sort: PhraseSort;
  sortOptions: Array<{ value: PhraseSort; label: string }>;
  onSortChange: (sort: PhraseSort) => void;
  filterButton: ReactNode;
  format: PracticeFormat;
  selectedMechanisms: ReadonlySet<ConnectedSpeechMechanism>;
  onToggleMechanism: (mechanism: ConnectedSpeechMechanism) => void;
  onClearAll: () => void;
}>) {
  const t = useTranslate();
  const searchField = (
    <SearchField
      aria-label={t("filters.search")}
      icon={<SearchIcon size={17} />}
      onChange={(event) => onSearchChange(event.target.value)}
      placeholder={t(connectedSpeech ? "filters.placeholder" : "filters.search")}
      value={search}
      wrapperClassName="library-toolbar__search"
    />
  );
  const chips = mechanismChips(t, selectedMechanisms, onToggleMechanism);
  if (focus) {
    return (
      <>
        <header className="library-toolbar">
          <h1>{t("nav.library")}</h1>
          {searchField}
          {filterButton}
        </header>
        {connectedSpeech && <fieldset aria-label={t("filters.format")} className="library-formats">
          {practiceFormatTabs.map(([kind, definition]) => (
            <button
              aria-pressed={kind === format}
              key={kind}
              onClick={() => focus.onFormatChange(kind)}
              title={t(definition.hint)}
              type="button"
            >
              <span className="desktop-only">{t(definition.title)}</span>
              <span className="mobile-only">{t(shortFormat[kind])}</span>
              <span className="library-format-count">{focus.counts[kind]}</span>
            </button>
          ))}
        </fieldset>}
        {chips.length > 0 && <div className="filter-chips">{chips}</div>}
      </>
    );
  }
  return (
    <>
      <div className="library-toolbar">
        {searchField}
        {filterButton}
        <SelectInput
          aria-label={t("filters.sort")}
          className="phrase-sort desktop-only"
          onChange={(event) => onSortChange(event.target.value as PhraseSort)}
          value={sort}
        >
          {sortOptions.map((option) => (
            <option key={option.value} value={option.value}>{t(option.label)}</option>
          ))}
        </SelectInput>
      </div>

      <div className="filter-chips mobile-only">
        <Chip>{t(PRACTICE_FORMATS[format].title)}</Chip>
        {chips}
        {(selectedMechanisms.size > 0 || search) && (
          <Button onClick={onClearAll} size="sm" variant="ghost">{t("filters.clear")}</Button>
        )}
      </div>
    </>
  );
}
