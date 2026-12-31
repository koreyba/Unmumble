// Shared bindings: ?1 chat ID, ?2 user ID, ?3 lease check time in UTC.
export const isOwnedChat = "id = ?1 AND user_id = ?2";
export const hasActiveTurn = `EXISTS (
  SELECT 1 FROM ai_chat_assistant_attempts
  WHERE chat_id = ?1 AND user_id = ?2 AND status = 'pending' AND lease_expires_at > ?3
)`;
