import { clientLanguage } from "../../../lib/learning-language.ts";
import type { Translate } from "@/app/components/interface-language";
import {
  comparePhrases,
  mechanismChoices,
  practiceFormatTabs,
  practiceTabs,
  type Phrase,
  type PhraseSort,
  type Surface,
  type PhraseStatus,
  type PracticeSource,
} from "./model.ts";
import {
  CONNECTED_SPEECH_MECHANISMS,
  PRACTICE_FORMATS,
  type ConnectedSpeechMechanism,
  type PracticeFormat,
} from "../../../lib/catalog/connected-speech-catalog.ts";

type ListFilters = {
  surface: Surface;
  activeTab: PhraseStatus;
  activeFormat: PracticeFormat;
  catalogSearch: string;
  phraseSort: PhraseSort;
  practiceSources: Set<PracticeSource>;
  selectedMechanisms: Set<ConnectedSpeechMechanism>;
};

export function resultCount(t: Translate, count: number, noun: "phrase" | "card") {
  if (noun === "card") return t(count === 1 ? "library.card" : "library.cards", { count });
  return t(count === 1 ? "practice.one" : "practice.count", { count });
}

export function listCounts(phrases: Phrase[]) {
  const counts = Object.fromEntries(
    ["pick", ...practiceTabs.map((tab) => tab.id)].map((status) => [
      status,
      phrases.filter((phrase) => phrase.status === status).length,
    ])
  ) as Record<PhraseStatus, number>;

  // Counts describe the catalog exactly as the list shows it: phrases you already added stay in it.
  const formatCounts = Object.fromEntries(practiceFormatTabs.map(([kind]) => [
    kind,
    phrases.filter((phrase) => phrase.analysis?.kind === kind).length,
  ])) as Record<PracticeFormat, number>;

  return { counts, formatCounts };
}

export function countMechanisms(phrases: Phrase[], activeFormat: PracticeFormat) {
  const formatPhrases = phrases.filter((p) => p.analysis?.kind === activeFormat);
  return Object.fromEntries(mechanismChoices.map(([mech]) => [
    mech,
    formatPhrases.filter((p) => p.analysis?.mechanisms.includes(mech)).length,
  ])) as Record<ConnectedSpeechMechanism, number>;
}

export function countSources(phrases: Phrase[], activeTab: PhraseStatus) {
  return {
    catalog: phrases.filter((p) => p.status === activeTab && p.sourceType !== "custom").length,
    custom: phrases.filter((p) => p.status === activeTab && p.sourceType === "custom").length,
  };
}

export function sortedList(phrases: Phrase[], {
  surface, activeTab, activeFormat, catalogSearch, phraseSort, practiceSources, selectedMechanisms,
}: ListFilters) {
  return phrases
    .filter((phrase) => {
      if (surface === "library") {
        if (phrase.analysis?.kind === activeFormat) {
          if (selectedMechanisms.size > 0 && !phrase.analysis.mechanisms.some((m) => selectedMechanisms.has(m))) {
            return false;
          }
          if (catalogSearch.trim()) {
            const query = catalogSearch.trim().toLocaleLowerCase(clientLanguage());
            const haystack = `${phrase.text} ${phrase.analysis.pattern} ${phrase.analysis.ipa}`.toLocaleLowerCase(clientLanguage());
            return haystack.includes(query);
          }
          return true;
        }
        return false;
      }

      if (phrase.status !== activeTab) return false;
      if (practiceSources.size < 2) {
        if (!practiceSources.has("catalog") && phrase.sourceType !== "custom") return false;
        if (!practiceSources.has("custom") && phrase.sourceType === "custom") return false;
      }
      if (selectedMechanisms.size > 0) {
        if (!phrase.analysis || !phrase.analysis.mechanisms.some((m) => selectedMechanisms.has(m))) {
          return false;
        }
      }
      return true;
    })
    .sort((a, b) => comparePhrases(a, b, phraseSort));
}

export function groupCatalog(
  visible: Phrase[], focus: boolean, t: Translate,
  { surface, activeFormat, catalogSearch, selectedMechanisms }: Pick<ListFilters,
    "surface" | "activeFormat" | "catalogSearch" | "selectedMechanisms">,
) {
  if (surface !== "library" || (focus && !visible.length)) return [];
  // Spoken forms and real phrases often combine several mechanisms. Present
  // them once, in the chosen order, instead of repeating them in each group.
  const flat = focus || (visible.length > 0 && visible.every(row => !row.analysis?.mechanisms.length));
  if (flat && activeFormat !== "atom" && !catalogSearch.trim() && !selectedMechanisms.size) {
    const format = PRACTICE_FORMATS[activeFormat];
    return [{
      key: activeFormat, title: format.title, hint: format.hint, mechanismKey: null, rows: visible,
    }];
  }
  if (catalogSearch.trim() || selectedMechanisms.size > 0) {
    const mechanismKey = selectedMechanisms.size === 1 ? Array.from(selectedMechanisms)[0] : null;
    const mechanism = mechanismKey && CONNECTED_SPEECH_MECHANISMS[mechanismKey];
    const count = focus ? resultCount(t, visible.length, "phrase") : t("library.found", { count: visible.length });
    return [{
      key: "filtered",
      title: mechanism?.title ?? t("library.matches"),
      hint: mechanism?.hint ?? count,
      mechanismKey,
      rows: visible,
    }];
  }

  return mechanismChoices.map(([mechKey, mechDef]) => {
    const rows = visible.filter((p) => p.analysis?.mechanisms.includes(mechKey));
    return {
      key: mechKey,
      title: mechDef.title,
      hint: mechDef.hint,
      mechanismKey: mechKey,
      rows,
    };
  }).filter((group) => group.rows.length > 0);
}
