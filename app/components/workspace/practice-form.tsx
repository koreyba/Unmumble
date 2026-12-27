import { useTranslate } from "@/app/components/interface-language";
import type { FormEvent, ReactNode } from "react";
import { Button, IconButton, PlusIcon, SearchField, SearchIcon, SelectInput } from "@/app/components/ui";
import type { PhraseSort } from "./model";

const INPUT_ID = "practice-search-input";

/** The Practice toolbar: one field that filters saved phrases and adds new ones. */
export function PracticeForm({
  value,
  onChange,
  busy,
  onSubmit,
  sort,
  sortOptions,
  onSortChange,
  sortButton,
  filterButton,
  focus,
}: Readonly<{
  value: string;
  onChange: (value: string) => void;
  busy: boolean;
  onSubmit: (event: FormEvent) => void;
  sort: PhraseSort;
  sortOptions: Array<{ value: PhraseSort; label: string }>;
  onSortChange: (sort: PhraseSort) => void;
  sortButton?: ReactNode;
  filterButton: ReactNode;
  focus?: boolean;
}>) {
  const t = useTranslate();
  if (focus) {
    return (
      <form className="library-toolbar" onSubmit={onSubmit}>
        <h1>{t("library.practice")}</h1>
        <div className="practice-search" data-tour="practice-search">
          <SearchField
            data-tour="practice-input"
            aria-label={t("practice.searchAdd")}
            icon={<SearchIcon size={17} />}
            id={INPUT_ID}
            maxLength={240}
            onChange={(event) => onChange(event.target.value)}
            placeholder={t("practice.searchAdd")}
            value={value}
          />
          {value.trim() && (
            <IconButton data-tour="practice-add" className="practice-search__add" label={t("practice.addPhrase")} loading={busy} type="submit" variant="ghost">
              <PlusIcon size={19} />
            </IconButton>
          )}
        </div>
        {sortButton}
        {filterButton}
      </form>
    );
  }
  return (
    <form className="practice-form" onSubmit={onSubmit}>
      <label className="sr-only" htmlFor={INPUT_ID}>{t("practice.search")}</label>
      <div className="practice-form__row">
        <SearchField
          icon={<SearchIcon size={17} />}
          id={INPUT_ID}
          onChange={(event) => onChange(event.target.value)}
          placeholder={t("practice.searchWord")}
          type="text"
          value={value}
          wrapperClassName="practice-form__field"
        />
        <Button
          collapse
          disabled={busy || !value.trim()}
          icon={<PlusIcon size={17} />}
          type="submit"
          variant="primary"
        >
          {t("practice.toLearn")}
        </Button>
        {filterButton}
      </div>

      <div className="practice-form__helper">
        <span>{t("practice.searchHint")}</span>
        <SelectInput
          aria-label={t("practice.sort")}
          className="phrase-sort desktop-only"
          onChange={(event) => onSortChange(event.target.value as PhraseSort)}
          value={sort}
        >
          {sortOptions.map((option) => (
            <option key={option.value} value={option.value}>{t(option.label)}</option>
          ))}
        </SelectInput>
      </div>
    </form>
  );
}
