// The Worker test compares these groups with tools/list for both access levels.
// A new tool can usually join an existing group without changing the guide text.
export const vocabularyFeatures = {
  "connect.save": ["add_phrases"],
  "connect.find": ["list_phrases", "search_phrases", "get_phrase"],
  "connect.cards": ["update_phrases", "delete_phrases"],
  "connect.meanings": ["hide_translation", "select_meaning", "delete_meaning"],
  "connect.progress": [
    "move_phrases",
    "get_vocabulary_stats",
    "log_practice",
    "get_review_candidates",
    "get_practice_history",
    "delete_practice_event",
  ],
  "connect.library": ["list_catalog", "add_catalog_phrase"],
  "connect.listen": ["start_practice"],
};

export const exampleFeatures = {
  "connect.clips": ["list_examples", "save_example", "delete_example"],
};
