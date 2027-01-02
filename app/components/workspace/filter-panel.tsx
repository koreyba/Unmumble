import { type Translate, useTranslate } from "@/app/components/interface-language";
import {
  CONNECTED_SPEECH_MECHANISMS,
  type ConnectedSpeechMechanism,
  type PracticeFormat,
} from "@/lib/catalog/connected-speech-catalog";
import { Badge, Button, CheckIcon, ChipButton, CloseIcon, FilterIcon, IconButton, InfoPopover, cx } from "@/app/components/ui";
import { mechanismChoices, practiceFormatTabs, shortMechanismTitle, type PracticeSource, type Surface } from "./model";

/** Explains one connected-speech mechanism in a popover; `example` is a real phrase from the catalog. */
export function MechanismHelp({
  mechanism,
  helpKey,
  label,
  example,
  openKey,
  onOpenChange,
  align,
}: Readonly<{
  mechanism: ConnectedSpeechMechanism;
  helpKey: string;
  label: string;
  example: string;
  openKey: string | null;
  onOpenChange: (key: string | null) => void;
  align?: "start" | "end";
}>) {
  const t = useTranslate();
  const definition = CONNECTED_SPEECH_MECHANISMS[mechanism];
  return (
    <InfoPopover
      align={align}
      example={example || undefined}
      label={label}
      onOpenChange={(open) => onOpenChange(open ? helpKey : null)}
      open={openKey === helpKey}
      title={t(definition.title)}
    >
      {t(definition.description)}
    </InfoPopover>
  );
}

function OptionCheck({ checked }: Readonly<{ checked: boolean }>) {
  return (
    <span aria-hidden="true" className={cx("filter-check", checked && "is-checked")}>
      {checked && <CheckIcon size={12} strokeWidth={3} />}
    </span>
  );
}

export type FilterPanelProps = {
  surface: Surface;
  /** Distinguishes popover ids between the desktop sidebar and the mobile sheet. */
  variant: "sidebar" | "sheet";
  formatInToolbar?: boolean;
  connectedSpeech: boolean;
  activeFormat: PracticeFormat;
  formatCounts: Record<PracticeFormat, number>;
  onFormatChange: (format: PracticeFormat) => void;
  practiceSources: ReadonlySet<PracticeSource>;
  practiceSourceCounts: Record<PracticeSource, number>;
  onToggleSource: (source: PracticeSource) => void;
  selectedMechanisms: ReadonlySet<ConnectedSpeechMechanism>;
  mechanismCounts: Record<ConnectedSpeechMechanism, number>;
  allMechanismsCount: number;
  onToggleMechanism: (mechanism: ConnectedSpeechMechanism) => void;
  onClearMechanisms: () => void;
  openHelpKey: string | null;
  onHelpChange: (key: string | null) => void;
  mechanismExample: (mechanism: ConnectedSpeechMechanism) => string;
  onReset: () => void;
};

/** Filters shared by the desktop sidebar and the mobile bottom sheet. */
export function FilterPanel(props: Readonly<FilterPanelProps>) {
  const t = useTranslate();
  const {
    surface, variant, activeFormat, formatCounts, onFormatChange, practiceSources, practiceSourceCounts,
    onToggleSource, selectedMechanisms, mechanismCounts, allMechanismsCount, onToggleMechanism,
    onClearMechanisms, openHelpKey, onHelpChange, mechanismExample, onReset,
  } = props;
  const sourceRows: Array<{ id: PracticeSource; label: string }> = [
    { id: "catalog", label: "library.fromCatalog" },
    { id: "custom", label: "library.yourPhrases" },
  ];

  return (
    <>
      <div className="filter-panel__header">
        <strong>{t("library.filters")}</strong>
        <button className="filter-panel__reset" onClick={onReset} type="button">{t("filters.reset")}</button>
      </div>

      {surface === "library" && !props.formatInToolbar && props.connectedSpeech && (
        <div className="filter-group">
          <span className="filter-group__title">{t("filters.format")}</span>
          <div className="filter-options" role="radiogroup" aria-label={t("filters.format")}>
            {practiceFormatTabs.map(([kind, definition]) => {
              const active = activeFormat === kind;
              return (
                <button
                  aria-checked={active}
                  className={cx("filter-option", active && "is-active")}
                  key={kind}
                  onClick={() => onFormatChange(kind)}
                  role="radio"
                  type="button"
                >
                  <span aria-hidden="true" className="filter-radio" />
                  <span className="filter-option__title">{t(definition.title)}</span>
                  <span className="filter-option__count">{formatCounts[kind] ?? 0}</span>
                </button>
              );
            })}
          </div>
        </div>
      )}
      {surface === "practice" && (
        <div className="filter-group">
          <span className="filter-group__title">{t("filters.source")}</span>
          <div className="filter-options">
            {sourceRows.map((row) => {
              const checked = practiceSources.has(row.id);
              return (
                <button
                  aria-checked={checked}
                  className={cx("filter-option", checked && "is-active")}
                  key={row.id}
                  onClick={() => onToggleSource(row.id)}
                  role="checkbox"
                  type="button"
                >
                  <OptionCheck checked={checked} />
                  <span className="filter-option__title">{t(row.label)}</span>
                  <span className="filter-option__count">{practiceSourceCounts[row.id]}</span>
                </button>
              );
            })}
          </div>
        </div>
      )}

      {props.connectedSpeech && <div className="filter-group">
        <div className="filter-group__heading">
          <span className="filter-group__title">{t("filters.mechanism")}</span>
          <span className="filter-group__hint">{t("filters.explain")}</span>
        </div>

        <div className="filter-options">
          {surface === "library" && (
            <button
              aria-checked={selectedMechanisms.size === 0}
              className={cx("filter-option", "filter-option--all", selectedMechanisms.size === 0 && "is-active")}
              onClick={onClearMechanisms}
              role="checkbox"
              type="button"
            >
              <OptionCheck checked={selectedMechanisms.size === 0} />
              <span className="filter-option__title">{t("filters.all")}</span>
              <span className="filter-option__count">{allMechanismsCount}</span>
            </button>
          )}

          {mechanismChoices.map(([mechanism, definition]) => {
            const checked = selectedMechanisms.has(mechanism);
            return (
              <div className={cx("filter-option", "filter-option--mechanism", checked && "is-active")} key={mechanism}>
                <label className="filter-option__label">
                  <input
                    aria-label={t(definition.title)}
                    checked={checked}
                    className="ui-visually-hidden"
                    onChange={() => onToggleMechanism(mechanism)}
                    type="checkbox"
                  />
                  <OptionCheck checked={checked} />
                  <span className="filter-option__text">
                    <span className="filter-option__title">{t(definition.title)}</span>
                    <span className="filter-option__hint">{t(definition.hint)}</span>
                  </span>
                </label>
                <MechanismHelp
                  align="end"
                  example={mechanismExample(mechanism)}
                  helpKey={`filter:${mechanism}${variant === "sheet" ? "-mobile" : ""}`}
                  label={t(definition.title)}
                  mechanism={mechanism}
                  onOpenChange={onHelpChange}
                  openKey={openHelpKey}
                />
                {surface === "library" && <span className="filter-option__count">{mechanismCounts[mechanism] || 0}</span>}
              </div>
            );
          })}
        </div>
      </div>}
    </>
  );
}

/** Opens the filter sheet on small screens; shows how many filters are active. */
export function MobileFilterButton({ activeCount, onClick }: Readonly<{ activeCount: number; onClick: () => void }>) {
  const t = useTranslate();
  return (
    <Button
      aria-label={activeCount > 0 ? t("filters.active", { count: activeCount }) : t("filters.open")}
      className="mobile-filter-trigger mobile-only"
      icon={<FilterIcon size={17} />}
      onClick={onClick}
      variant={activeCount > 0 ? "soft" : "secondary"}
    >
      {activeCount > 0 && <Badge className="filter-count-badge" tone="info">{activeCount}</Badge>}
    </Button>
  );
}

export function FocusFilterButton({
  filtered,
  includeSort = true,
  onClick,
}: Readonly<{ filtered: boolean; includeSort?: boolean; onClick: () => void }>) {
  const t = useTranslate();
  return (
    <IconButton
      aria-haspopup="dialog"
      className="library-filter"
      data-filtered={filtered || undefined}
      label={t(includeSort ? "filters.openAndSort" : "filters.open")}
      onClick={onClick}
      variant="ghost"
    >
      <svg aria-hidden="true" fill="none" height="22" stroke="currentColor" strokeLinecap="round" strokeWidth="1.8" viewBox="0 0 24 24" width="22">
        <path d="M3 7h3m4 0h11M3 17h11m4 0h3" />
        <circle cx="8" cy="7" r="2" /><circle cx="16" cy="17" r="2" />
      </svg>
    </IconButton>
  );
}

export function FocusSortButton({
  reversed,
  onClick,
}: Readonly<{ reversed: boolean; onClick: () => void }>) {
  const t = useTranslate();
  const label = t(reversed ? "sort.oldest" : "sort.newest");
  return (
    <IconButton
      aria-pressed={reversed}
      className="library-sort"
      data-reversed={reversed || undefined}
      label={label}
      onClick={onClick}
      title={label}
      variant="ghost"
    >
      <svg aria-hidden="true" fill="none" height="20" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" strokeWidth="1.8" viewBox="0 0 24 24" width="20">
        <path d="M8 5v14m0 0-3.5-3.5M8 19l3.5-3.5" opacity={reversed ? 0.38 : 1} />
        <path d="M16 19V5m0 0-3.5 3.5M16 5l3.5 3.5" opacity={reversed ? 1 : 0.38} />
      </svg>
    </IconButton>
  );
}

export function mechanismChips(
  t: Translate,
  selectedMechanisms: ReadonlySet<ConnectedSpeechMechanism>,
  onToggleMechanism: (mechanism: ConnectedSpeechMechanism) => void,
) {
  return Array.from(selectedMechanisms).map((mechanism) => (
    <ChipButton
      active
      aria-label={t("filters.remove", { label: t(shortMechanismTitle(mechanism)) })}
      key={mechanism}
      onClick={() => onToggleMechanism(mechanism)}
    >
      {t(shortMechanismTitle(mechanism))}
      <CloseIcon size={12} />
    </ChipButton>
  ));
}
