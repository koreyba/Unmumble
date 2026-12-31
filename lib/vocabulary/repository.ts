import { createVocabularyCommands, type RepositoryOptions } from "./repository-commands.ts";
import { getEntry, getEntryForMeaning, getStats } from "./saved-entries.ts";
import { listMeanings } from "./saved-meanings.ts";
import { listPage, listRecent, searchPage } from "./saved-pages.ts";

export function createVocabularyRepository(db: D1Database, options: RepositoryOptions = {}) {
  const { addEntry, addMeaning, updateMeaning } = createVocabularyCommands(db, options);
  return {
    addEntry,
    addMeaning,
    getEntry: getEntry.bind(null, db),
    getEntryForMeaning: getEntryForMeaning.bind(null, db),
    getStats: getStats.bind(null, db),
    listMeanings: listMeanings.bind(null, db),
    listPage: listPage.bind(null, db),
    listRecent: listRecent.bind(null, db),
    searchPage: searchPage.bind(null, db),
    updateMeaning,
  };
}

export {
  cleanVocabularySearchQuery, VOCABULARY_SEARCH_MAX_QUERY_CHARACTERS,
  VocabularyRepositoryError, type VocabularyRepositoryErrorCode,
} from "./repository-validation.ts";
export type { VocabularyEntryForMeaning } from "./saved-entries.ts";
export {
  normalizeVocabularyMeaning,
  VOCABULARY_LEGACY_MEANING_ID,
  VOCABULARY_LIMITS,
  type VocabularyEntry,
  type VocabularyCategory,
  type VocabularyCategoryFilter,
  type VocabularyMeaning,
  type VocabularyMeaningList,
  type VocabularyPage,
  type VocabularyPageCursor,
  type VocabularyStatus,
} from "./contracts.ts";
