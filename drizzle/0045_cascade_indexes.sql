-- Deletes look up the child key alone. The user-leading indexes serve account reads.
CREATE INDEX idx_phrase_meanings_phrase ON phrase_meanings(phrase_id);
--> statement-breakpoint
CREATE INDEX idx_phrase_examples_phrase ON phrase_examples(phrase_id);
--> statement-breakpoint
CREATE INDEX idx_saved_videos_origin ON saved_videos(origin_phrase_id) WHERE origin_phrase_id IS NOT NULL;
--> statement-breakpoint
CREATE INDEX idx_chat_items_phrase ON ai_chat_practice_items(phrase_id) WHERE phrase_id IS NOT NULL;
--> statement-breakpoint
CREATE INDEX idx_chat_items_meaning ON ai_chat_practice_items(selected_meaning_id) WHERE selected_meaning_id IS NOT NULL;
--> statement-breakpoint
CREATE INDEX idx_chat_attempts_user_message ON ai_chat_assistant_attempts(user_message_id);
--> statement-breakpoint
CREATE INDEX idx_chat_attempts_chat ON ai_chat_assistant_attempts(chat_id);
--> statement-breakpoint
CREATE INDEX idx_chat_tools_user_message ON ai_chat_tool_calls(user_message_id);
--> statement-breakpoint
CREATE INDEX idx_chat_tools_chat ON ai_chat_tool_calls(chat_id);
--> statement-breakpoint
-- 0016 created both indexes on exactly (chat_id, sequence). Keep the unique one.
DROP INDEX idx_ai_chat_messages_chat_sequence;
