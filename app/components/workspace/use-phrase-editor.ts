import { type FormEvent, useState } from "react";
import type { Phrase, PhraseStatus } from "./model";
import type { PhraseEdit } from "./phrase-editor";
import { tourEntry } from "./practice-tour";
import { filterPracticePhrases } from "@/lib/practice-list";
import { clientLanguage } from "@/lib/learning-language";
import { normalizeVocabularyTarget } from "@/lib/vocabulary/contracts";
import { translationKey, translationMatch } from "@/lib/vocabulary/card-match";
import type { WorkspaceFilters } from "./use-workspace-filters";
import type { WorkspaceData } from "./use-workspace-data";
import { addPhrase, editPhrase } from "./phrase-commands";

function vocabularyKey(text: string) {
  return normalizeVocabularyTarget(text, clientLanguage());
}

type Options = {
  data: WorkspaceData;
  filters: WorkspaceFilters;
  tour: boolean;
  phrases: Phrase[];
  pending: Phrase[];
  selectPracticeTab: (tab: PhraseStatus) => void;
  handleUndoRemoval: (phrase: Phrase) => void;
  loadReviewBoard: () => Promise<void>;
};

export function usePhraseEditor({
  data, filters, tour, phrases, pending, selectPracticeTab, handleUndoRemoval, loadReviewBoard,
}: Options) {
  const {
    accountFetch, allPhrases, setPhrases, isCurrentAccount, viewer, loading, loadAccount, busyId, setBusyId, setError, setNotice,
  } = data;
  const {
    surface, focus, practiceSearch, setPracticeSearch, practiceSources, setPracticeSources, setSelectedMechanisms,
  } = filters;
  const [editor, setEditor] = useState<{ phrase: Phrase; adding?: boolean } | null>(null);

  function showSavedPhrase(nextStatus: PhraseStatus) {
    setPracticeSearch("");
    selectPracticeTab(nextStatus);
    window.scrollTo(0, 0);
    if (focus) {
      setPracticeSources(new Set(["catalog", "custom"]));
      setSelectedMechanisms(new Set());
    }
  }

  async function addCustom(event: FormEvent) {
    event.preventDefault();
    const text = practiceSearch.normalize("NFC").trim().replace(/\s+/gu, " ");
    if (!text || (focus && (busyId || loading))) return;
    if (tour) {
      setPhrases([tourEntry(text)]);
      showSavedPhrase("to_learn");
      return;
    }
    if (!viewer) return;
    const target = vocabularyKey(text);
    const saved = phrases.find(item => item.status !== "pick" && vocabularyKey(item.text) === target);
    if (saved) {
      setEditor({ phrase: saved, adding: true });
      return;
    }
    await saveCustom({ text, translation: "" });
  }

  async function saveCustom({ text, translation }: PhraseEdit) {
    const target = vocabularyKey(text);
    const justRemoved = pending.find(phrase => vocabularyKey(phrase.text) === target
      && (!translation || translationMatch(translation, phrase.translation) === "saved"));
    if (justRemoved) {
      handleUndoRemoval(justRemoved);
      showSavedPhrase(justRemoved.status);
      return;
    }
    setBusyId("new");
    setError("");
    setNotice("");
    try {
      const data = await addPhrase(accountFetch, { text, translation });
      if (!isCurrentAccount()) return;
      const nextStatus = data.status || "to_learn";
      showSavedPhrase(nextStatus);
      const previous = allPhrases.find(phrase => phrase.id === data.id);
      if (data.created === false && data.id) {
        const filled = previous && !previous.translation && data.translation;
        if (filled) setNotice("practice.saved");
        else if (data.translationPending) setNotice("practice.duplicatePending");
        else setNotice(focus ? "practice.alreadySaved" : "practice.duplicate");
        if (!previous && viewer) {
          // A plugin or another tab may have saved this card since Practice loaded.
          await loadAccount(viewer);
          return;
        }
      } else if (focus) {
        setNotice(data.translationPending ? "practice.pending" : "practice.saved");
      } else {
        setNotice(data.translationPending ? "practice.savedPending" : "practice.savedTranslation");
      }
      if (previous) {
        setPhrases((currentPhrases) => currentPhrases.map((phrase) => phrase.id === data.id
          ? {
              ...phrase,
              status: nextStatus,
              translation: data.translation ?? phrase.translation,
              context: data.context ?? phrase.context,
              updated_at: data.updated_at || phrase.updated_at,
            }
          : phrase));
        return;
      }
      const nextPhrase: Phrase = {
        id: data.id || `custom-${Date.now()}`,
        text,
        pattern: text,
        ipa: "",
        translation: data.translation || "",
        context: data.context || "",
        source_type: "custom",
        sourceType: "custom",
        catalog_order: null,
        status: nextStatus,
        created_at: data.created_at || new Date().toISOString(),
        updated_at: data.updated_at || new Date().toISOString(),
        analysis: null,
      };
      setPhrases(current => current.some(phrase => phrase.id === nextPhrase.id) ? current : [...current, nextPhrase]);
    } catch (reason) {
      if (translation) throw new Error("practice.saveError");
      setError(reason instanceof Error ? reason.message : "Could not add the phrase.");
    } finally {
      setBusyId(null);
    }
  }

  async function saveEdit(phrase: Phrase, edit: PhraseEdit) {
    const current = phrases.find((item) => item.id === phrase.id);
    if (!current || current.text !== phrase.text || current.translation !== phrase.translation
        || current.status !== phrase.status || current.updated_at !== phrase.updated_at) {
      throw new Error("phrase.editConflict");
    }
    const renamed = edit.text !== phrase.text;
    const personalCopy = renamed && phrase.sourceType !== "custom";
    const target = vocabularyKey(edit.text);
    const key = translationKey(edit.translation);
    if (phrases.some(item => item.id !== phrase.id && item.status !== "pick"
        && vocabularyKey(item.text) === target && translationKey(item.translation) === key)) {
      throw new Error("practice.duplicate");
    }

    const edited: Phrase = { ...phrase, ...edit };
    if (tour) {
      setPhrases([edited]);
      return;
    }
    if (renamed) {
      edited.sourceType = edited.source_type = "custom";
      edited.analysis = null;
      edited.pattern = edit.text;
      edited.ipa = "";
      edited.catalog_order = null;
    }
    const data = await editPhrase(accountFetch, phrase, edit);
    if (!isCurrentAccount()) return;
    edited.id = data.id;
    if (typeof data.context === "string") edited.context = data.context;
    setPhrases((items) => items.flatMap((item): Phrase[] => {
      if (item.id !== phrase.id) return [item];
      return personalCopy ? [{ ...item, status: "pick", translation: "" }, edited] : [edited];
    }));
    if (surface === "practice" && personalCopy) void loadReviewBoard();
    if (personalCopy) {
      if (!practiceSources.has("custom")) setPracticeSources(new Set(["custom", "catalog"]));
      setSelectedMechanisms(new Set());
    }
    if (practiceSearch.trim() && !filterPracticePhrases([edited], practiceSearch).length) setPracticeSearch("");
    setNotice("practice.saved");
  }

  return { editor, setEditor, addCustom, saveCustom, saveEdit };
}
