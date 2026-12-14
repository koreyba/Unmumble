import type { ReactNode } from "react";
import { PRACTICE_FORMATS, type ConnectedSpeechMechanism, type PracticeFormat } from "@/lib/catalog/connected-speech-catalog";
import { Button, Chip, ChipButton, CloseIcon, IconButton, SearchField, SearchIcon, SelectInput } from "@/app/components/ui";
import { practiceFormatTabs, shortMechanismTitle, type PhraseSort } from "./model";

const shortFormat: Record<PracticeFormat, string> = {
  atom: "One change",
  lexicon: "Spoken forms",
  stack: "Real phrases",
};

/** Library search and filters. The preview keeps formats visible at every width. */
export function LibraryToolbar({
  focus,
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
  focus?: {
    counts: Record<PracticeFormat, number>;
    onFormatChange: (format: PracticeFormat) => void;
    onOpenFilters: () => void;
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
  const searchField = (
    <SearchField
      aria-label="Search the catalog"
      icon={<SearchIcon size={17} />}
      onChange={(event) => onSearchChange(event.target.value)}
      placeholder="Search phrase or sound"
      value={search}
      wrapperClassName="library-toolbar__search"
    />
  );
  const chips = Array.from(selectedMechanisms).map((mechanism) => (
    <ChipButton
      active
      aria-label={`Remove filter ${shortMechanismTitle(mechanism)}`}
      key={mechanism}
      onClick={() => onToggleMechanism(mechanism)}
    >
      {shortMechanismTitle(mechanism)}
      <CloseIcon size={12} />
    </ChipButton>
  ));
  if (focus) {
    const filtered = selectedMechanisms.size > 0 || sort !== "recommended";
    return (
      <>
        <header className="library-toolbar">
          <h1>Library</h1>
          {searchField}
          <IconButton
            aria-haspopup="dialog"
            className="library-filter"
            data-filtered={filtered || undefined}
            label="Open filters and sorting"
            onClick={focus.onOpenFilters}
            variant="ghost"
          >
            <svg aria-hidden="true" fill="none" height="22" stroke="currentColor" strokeLinecap="round" strokeWidth="1.8" viewBox="0 0 24 24" width="22">
              <path d="M3 7h3m4 0h11M3 17h11m4 0h3" />
              <circle cx="8" cy="7" r="2" /><circle cx="16" cy="17" r="2" />
            </svg>
          </IconButton>
        </header>
        <div aria-label="Practice format" className="library-formats" role="group">
          {practiceFormatTabs.map(([kind, definition]) => (
            <button
              aria-pressed={kind === format}
              key={kind}
              onClick={() => focus.onFormatChange(kind)}
              title={definition.hint}
              type="button"
            >
              <span className="desktop-only">{definition.title}</span>
              <span className="mobile-only">{shortFormat[kind]}</span>
              <span className="library-format-count">{focus.counts[kind]}</span>
            </button>
          ))}
        </div>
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
          aria-label="Sort catalog"
          className="phrase-sort desktop-only"
          onChange={(event) => onSortChange(event.target.value as PhraseSort)}
          value={sort}
        >
          {sortOptions.map((option) => (
            <option key={option.value} value={option.value}>{option.label}</option>
          ))}
        </SelectInput>
      </div>

      <div className="filter-chips mobile-only">
        <Chip>{PRACTICE_FORMATS[format].title}</Chip>
        {chips}
        {(selectedMechanisms.size > 0 || search) && (
          <Button onClick={onClearAll} size="sm" variant="ghost">Clear all</Button>
        )}
      </div>
    </>
  );
}
