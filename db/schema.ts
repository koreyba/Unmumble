import { sql } from "drizzle-orm";
import { check, foreignKey, index, integer, primaryKey, real, sqliteTable, text, uniqueIndex } from "drizzle-orm/sqlite-core";

export const users = sqliteTable("users", {
  id: text("id").primaryKey(),
  email: text("email").notNull().default(""),
  googleSub: text("google_sub"),
  displayName: text("display_name").notNull().default(""),
  givenName: text("given_name"),
  preferredName: text("preferred_name"),
  chatVoice: text("chat_voice"),
  chatCustomization: text("chat_customization").notNull().default("{}"),
  nativeLanguage: text("native_language").notNull().default("ru"),
  autoMoveToLearned: integer("auto_move_to_learned", { mode: "boolean" }).notNull().default(true),
  practiceTour: text("practice_tour", { enum: ["pending", "skipped", "completed"] }).notNull().default("pending"),
  trainerTour: text("trainer_tour", { enum: ["pending", "skipped", "completed"] }).notNull().default("pending"),
  createdAt: text("created_at").notNull(),
  updatedAt: text("updated_at").notNull(),
}, (table) => [
  uniqueIndex("idx_users_google_sub").on(table.googleSub),
  index("idx_users_login_email").on(sql`${table.email} COLLATE NOCASE`),
  check("users_auto_move_to_learned_check", sql`${table.autoMoveToLearned} IN (0, 1)`),
  check("users_practice_tour_check", sql`${table.practiceTour} IN ('pending', 'skipped', 'completed')`),
  check("users_trainer_tour_check", sql`${table.trainerTour} IN ('pending', 'skipped', 'completed')`),
]);

export const speechModelQuota = sqliteTable("speech_model_quota", {
  day: text("day").primaryKey().notNull(),
  reads: integer("reads").notNull(),
});

export const appSessions = sqliteTable("app_sessions", {
  tokenHash: text("token_hash").primaryKey(),
  userId: text("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  createdAt: text("created_at").notNull(),
  expiresAt: text("expires_at").notNull(),
}, (table) => [
  index("idx_app_sessions_user").on(table.userId),
  index("idx_app_sessions_expires").on(table.expiresAt),
]);

export const mobileLoginCodes = sqliteTable("mobile_login_codes", {
  codeHash: text("code_hash").primaryKey(),
  challenge: text("challenge").notNull(),
  sessionHash: text("session_hash").notNull().references(() => appSessions.tokenHash, { onDelete: "cascade" }),
  expiresAt: text("expires_at").notNull(),
}, (table) => [
  index("idx_mobile_login_expires").on(table.expiresAt),
  index("idx_mobile_login_session").on(table.sessionHash),
]);

export const iosWaitlist = sqliteTable("ios_waitlist", {
  email: text("email").primaryKey(),
  locale: text("locale").notNull(),
  createdAt: text("created_at").notNull(),
});

export const feedbackSubmissions = sqliteTable("feedback_submissions", {
  id: text("id").primaryKey(),
  category: text("category").notNull(),
  message: text("message").notNull(),
  pageUrl: text("page_url").notNull(),
  userAgent: text("user_agent").notNull().default(""),
  telegramStatus: text("telegram_status").notNull().default("pending"),
  createdAt: text("created_at").notNull(),
  telegramDeliveredAt: text("telegram_delivered_at"),
}, (table) => [
  index("idx_feedback_created").on(sql`${table.createdAt} DESC`),
  check(
    "feedback_submissions_category_check",
    sql`${table.category} IN ('bug', 'idea', 'other')`,
  ),
  check(
    "feedback_submissions_message_check",
    sql`length(${table.message}) BETWEEN 1 AND 2000`,
  ),
  check(
    "feedback_submissions_telegram_status_check",
    sql`${table.telegramStatus} IN ('pending', 'sent', 'not_configured', 'failed')`,
  ),
]);

export const phrases = sqliteTable("phrases", {
  learningLanguage: text("learning_language").notNull().default("en"),
  id: text("id").primaryKey(),
  text: text("text").notNull(),
  textKey: text("text_key").generatedAlwaysAs(sql`lower(CASE WHEN learning_language = 'de' THEN
    replace(replace(replace(replace(text, 'Ä', 'ä'), 'Ö', 'ö'), 'Ü', 'ü'), 'ẞ', 'ß')
    ELSE text END)`, { mode: "virtual" }),
  pattern: text("pattern").notNull(),
  ipa: text("ipa").notNull().default(""),
  translation: text("translation").notNull().default(""),
  context: text("context").notNull().default(""),
  sourceType: text("source_type").notNull(),
  catalogOrder: integer("catalog_order"),
  cardKey: text("card_key").notNull().default(""),
  ownerId: text("owner_id").references(() => users.id, { onDelete: "set null" }),
  status: text("status").notNull().default("pick"),
  createdAt: text("created_at").notNull(),
  updatedAt: text("updated_at").notNull(),
}, (table) => [
  index("idx_phrases_owner_updated").on(table.ownerId, table.learningLanguage, table.updatedAt),
  index("idx_phrases_text_nocase").on(table.learningLanguage, table.textKey).where(sql`${table.sourceType} = 'preset'`),
  uniqueIndex("idx_phrases_custom_card")
    .on(table.ownerId, table.learningLanguage, table.textKey, table.cardKey)
    .where(sql`${table.sourceType} = 'custom' AND ${table.ownerId} IS NOT NULL`),
]);

export const catalogPhraseAnalysis = sqliteTable("catalog_phrase_analysis", {
  phraseId: text("phrase_id").primaryKey().references(() => phrases.id, { onDelete: "cascade" }),
  kind: text("kind").notNull(),
  rank: integer("rank").notNull(),
  pattern: text("pattern").notNull(),
  ipa: text("ipa").notNull(),
  searchQuery: text("search_query").notNull(),
  alternateQuery: text("alternate_query"),
  active: integer("active").notNull().default(1),
}, (table) => [
  index("idx_catalog_analysis_active_kind_rank").on(table.active, table.kind, table.rank),
]);

export const phraseMechanisms = sqliteTable("phrase_mechanisms", {
  phraseId: text("phrase_id").notNull().references(() => phrases.id, { onDelete: "cascade" }),
  mechanism: text("mechanism").notNull(),
  displayOrder: integer("display_order").notNull(),
}, (table) => [
  primaryKey({ columns: [table.phraseId, table.mechanism] }),
  index("idx_phrase_mechanisms_mechanism_phrase").on(table.mechanism, table.phraseId),
]);

export const phraseProgress = sqliteTable("phrase_progress", {
  userId: text("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  phraseId: text("phrase_id").notNull().references(() => phrases.id, { onDelete: "cascade" }),
  status: text("status").notNull().default("pick"),
  practiceMeaningId: text("practice_meaning_id"),
  createdAt: text("created_at").notNull(),
  updatedAt: text("updated_at").notNull(),
}, (table) => [
  primaryKey({ columns: [table.userId, table.phraseId] }),
  index("idx_phrase_progress_phrase_user").on(table.phraseId, table.userId),
  index("idx_phrase_progress_user_status_created")
    .on(table.userId, table.status, sql`${table.createdAt} DESC`, sql`${table.phraseId} DESC`),
]);

export const phraseExamples = sqliteTable("phrase_examples", {
  id: text("id").primaryKey(),
  userId: text("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  phraseId: text("phrase_id").notNull().references(() => phrases.id, { onDelete: "cascade" }),
  provider: text("provider").notNull(),
  externalId: text("external_id").notNull(),
  query: text("query").notNull(),
  caption: text("caption").notNull().default(""),
  accent: text("accent").notNull().default(""),
  metadata: text("metadata").notNull().default("{}"),
  createdAt: text("created_at").notNull(),
}, (table) => [
  index("idx_phrase_examples_phrase").on(table.phraseId),
  uniqueIndex("idx_phrase_examples_phrase_provider_external")
    .on(table.userId, table.phraseId, table.provider, table.externalId),
  index("idx_phrase_examples_user_phrase_created")
    .on(table.userId, table.phraseId, table.createdAt),
]);

export const savedVideos = sqliteTable("saved_videos", {
  id: text("id").primaryKey(),
  userId: text("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  youtubeVideoId: text("youtube_video_id").notNull(),
  originPhraseId: text("origin_phrase_id").references(() => phrases.id, { onDelete: "set null" }),
  originQuery: text("origin_query").notNull().default(""),
  restoreQuery: text("restore_query").notNull().default(""),
  restoreAnchorSeconds: real("restore_anchor_seconds").notNull().default(-1),
  originCaption: text("origin_caption").notNull().default(""),
  language: text("language").notNull().default("english"),
  accent: text("accent").notNull().default(""),
  resumeSeconds: real("resume_seconds").notNull().default(0),
  resumeCaptionId: text("resume_caption_id").notNull().default(""),
  resumeCaptionText: text("resume_caption_text").notNull().default(""),
  progressUpdatedAt: text("progress_updated_at"),
  firstPlayedAt: text("first_played_at"),
  createdAt: text("created_at").notNull(),
  updatedAt: text("updated_at").notNull(),
}, (table) => [
  index("idx_saved_videos_origin").on(table.originPhraseId).where(sql`${table.originPhraseId} IS NOT NULL`),
  uniqueIndex("idx_saved_videos_user_youtube")
    .on(table.userId, table.language, table.youtubeVideoId),
  index("idx_saved_videos_user_updated")
    .on(table.userId, table.updatedAt),
  index("idx_saved_videos_user_updated_id")
    .on(table.userId, table.language, sql`${table.updatedAt} DESC`, sql`${table.id} ASC`),
]);

export const integrationSecrets = sqliteTable("integration_secrets", {
  id: text("id").primaryKey(),
  userId: text("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  provider: text("provider").notNull(),
  ciphertext: text("ciphertext").notNull(),
  iv: text("iv").notNull(),
  encryptionVersion: integer("encryption_version").notNull().default(2),
  createdAt: text("created_at").notNull(),
  updatedAt: text("updated_at").notNull(),
}, (table) => [
  uniqueIndex("idx_integration_secrets_user_provider")
    .on(table.userId, table.provider),
]);

export const phraseMeanings = sqliteTable("phrase_meanings", {
  id: text("id").primaryKey(),
  userId: text("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  phraseId: text("phrase_id").notNull().references(() => phrases.id, { onDelete: "cascade" }),
  translation: text("translation").notNull(),
  normalizedTranslation: text("normalized_translation").notNull(),
  context: text("context").notNull().default(""),
  createdAt: text("created_at").notNull(),
  updatedAt: text("updated_at").notNull(),
}, (table) => [
  index("idx_phrase_meanings_phrase").on(table.phraseId),
  index("idx_phrase_meanings_user_phrase_updated")
    .on(table.userId, table.phraseId, table.updatedAt),
  uniqueIndex("idx_phrase_meanings_user_phrase_normalized")
    .on(table.userId, table.phraseId, table.normalizedTranslation),
  index("idx_phrase_meanings_user_phrase_created")
    .on(table.userId, table.phraseId, table.createdAt, table.id),
]);

export const aiChats = sqliteTable("ai_chats", {
  learningLanguage: text("learning_language").notNull().default("en"),
  id: text("id").primaryKey(),
  userId: text("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  title: text("title").notNull().default(""),
  explanationLanguage: text("explanation_language").notNull().default("ru"),
  createdAt: text("created_at").notNull(),
  updatedAt: text("updated_at").notNull(),
}, (table) => [
  index("idx_ai_chats_user_updated").on(table.userId, table.learningLanguage, sql`${table.updatedAt} DESC`, sql`${table.id} DESC`),
]);

export const aiChatPracticeItems = sqliteTable("ai_chat_practice_items", {
  id: text("id").primaryKey(),
  chatId: text("chat_id").notNull().references(() => aiChats.id, { onDelete: "cascade" }),
  phraseId: text("phrase_id").references(() => phrases.id, { onDelete: "set null" }),
  textSnapshot: text("text_snapshot").notNull(),
  meaningMode: text("meaning_mode").notNull(),
  selectedMeaningId: text("selected_meaning_id").references(() => phraseMeanings.id, { onDelete: "set null" }),
  selectedMeaningSnapshot: text("selected_meaning_snapshot").notNull().default(""),
  createdAt: text("created_at").notNull(),
  updatedAt: text("updated_at").notNull(),
}, (table) => [
  index("idx_chat_items_phrase").on(table.phraseId).where(sql`${table.phraseId} IS NOT NULL`),
  index("idx_chat_items_meaning").on(table.selectedMeaningId).where(sql`${table.selectedMeaningId} IS NOT NULL`),
  index("idx_ai_chat_practice_items_chat_created").on(table.chatId, table.createdAt),
  check(
    "ai_chat_practice_items_meaning_mode_check",
    sql`${table.meaningMode} IN ('all_saved', 'selected', 'explore')`,
  ),
]);

export const aiChatMessages = sqliteTable("ai_chat_messages", {
  id: text("id").primaryKey(),
  chatId: text("chat_id").notNull().references(() => aiChats.id, { onDelete: "cascade" }),
  role: text("role").notNull(),
  sequence: integer("sequence").notNull(),
  content: text("content").notNull().default(""),
  status: text("status").notNull(),
  practiceContextJson: text("practice_context_json").notNull().default("[]"),
  clientMessageId: text("client_message_id").notNull(),
  provider: text("provider"),
  model: text("model"),
  usageJson: text("usage_json"),
  errorCode: text("error_code"),
  createdAt: text("created_at").notNull(),
  updatedAt: text("updated_at").notNull(),
}, (table) => [
  uniqueIndex("idx_ai_chat_messages_chat_sequence_unique").on(table.chatId, table.sequence),
  uniqueIndex("idx_ai_chat_messages_chat_client_role")
    .on(table.chatId, table.clientMessageId, table.role),
  index("idx_chat_progress")
    .on(table.chatId, sql`${table.createdAt} DESC`, sql`${table.sequence} DESC`, table.clientMessageId)
    .where(sql`${table.role} = 'user' AND ${table.status} = 'complete'`),
  check("ai_chat_messages_role_check", sql`${table.role} IN ('user', 'assistant')`),
  check(
    "ai_chat_messages_status_check",
    sql`${table.status} IN ('complete', 'pending', 'failed')`,
  ),
]);

export const aiChatAssistantAttempts = sqliteTable("ai_chat_assistant_attempts", {
  id: text("id").primaryKey(),
  userId: text("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  chatId: text("chat_id").notNull().references(() => aiChats.id, { onDelete: "cascade" }),
  userMessageId: text("user_message_id").notNull().references(() => aiChatMessages.id, { onDelete: "cascade" }),
  assistantMessageId: text("assistant_message_id").notNull().references(() => aiChatMessages.id, { onDelete: "cascade" }),
  attemptNumber: integer("attempt_number").notNull(),
  status: text("status").notNull(),
  leaseExpiresAt: text("lease_expires_at").notNull(),
  configuredProvider: text("configured_provider").notNull().default("unknown"),
  configuredModel: text("configured_model").notNull().default("unknown"),
  provider: text("provider"),
  model: text("model"),
  usageJson: text("usage_json"),
  errorCode: text("error_code"),
  terminalJson: text("terminal_json"),
  createdAt: text("created_at").notNull(),
  updatedAt: text("updated_at").notNull(),
  completedAt: text("completed_at"),
}, (table) => [
  index("idx_chat_attempts_user_message").on(table.userMessageId),
  index("idx_chat_attempts_chat").on(table.chatId),
  uniqueIndex("idx_ai_chat_assistant_attempts_message_number")
    .on(table.assistantMessageId, table.attemptNumber),
  uniqueIndex("idx_ai_chat_assistant_attempts_one_pending")
    .on(table.assistantMessageId)
    .where(sql`${table.status} = 'pending'`),
  uniqueIndex("idx_ai_chat_assistant_attempts_one_pending_chat")
    .on(table.chatId)
    .where(sql`${table.status} = 'pending'`),
  index("idx_ai_chat_assistant_attempts_user_chat_created")
    .on(table.userId, table.chatId, table.createdAt),
  check(
    "ai_chat_assistant_attempts_number_check",
    sql`${table.attemptNumber} > 0`,
  ),
  check(
    "ai_chat_assistant_attempts_status_check",
    sql`${table.status} IN ('pending', 'complete', 'failed', 'expired')`,
  ),
  check(
    "ai_chat_assistant_attempts_usage_json_check",
    sql`${table.usageJson} IS NULL OR (json_valid(${table.usageJson}) AND length(${table.usageJson}) <= 4096)`,
  ),
  check(
    "ai_chat_assistant_attempts_terminal_json_check",
    sql`${table.terminalJson} IS NULL OR (json_valid(${table.terminalJson}) AND length(${table.terminalJson}) <= 2048)`,
  ),
]);

export const aiChatToolMutationReceipts = sqliteTable("ai_chat_tool_mutation_receipts", {
  id: text("id").primaryKey(),
  userId: text("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  chatId: text("chat_id").notNull().references(() => aiChats.id, { onDelete: "cascade" }),
  userMessageId: text("user_message_id").notNull().references(() => aiChatMessages.id, { onDelete: "cascade" }),
  committedByAttemptId: text("committed_by_attempt_id").notNull().references(
    () => aiChatAssistantAttempts.id,
    { onDelete: "cascade" },
  ),
  providerToolCallId: text("provider_tool_call_id").notNull(),
  toolName: text("tool_name").notNull(),
  operation: text("operation").notNull(),
  targetKey: text("target_key").notNull(),
  argsJson: text("args_json").notNull(),
  argsSha256: text("args_sha256").notNull(),
  status: text("status").notNull(),
  resultJson: text("result_json").notNull(),
  errorCode: text("error_code"),
  entityType: text("entity_type"),
  entityId: text("entity_id"),
  createdAt: text("created_at").notNull(),
  completedAt: text("completed_at").notNull(),
}, (table) => [
  uniqueIndex("idx_ai_chat_tool_receipts_message_operation_target")
    .on(table.userMessageId, table.operation, table.targetKey),
  index("idx_ai_chat_tool_receipts_user_chat_completed")
    .on(table.userId, table.chatId, table.completedAt),
  index("idx_ai_chat_tool_receipts_attempt")
    .on(table.committedByAttemptId),
  check(
    "ai_chat_tool_receipts_status_check",
    sql`${table.status} IN ('committed', 'rejected')`,
  ),
  check(
    "ai_chat_tool_receipts_args_json_check",
    sql`json_valid(${table.argsJson}) AND length(${table.argsJson}) <= 4096`,
  ),
  check(
    "ai_chat_tool_receipts_result_json_check",
    sql`json_valid(${table.resultJson}) AND length(${table.resultJson}) <= 8192`,
  ),
  check(
    "ai_chat_tool_receipts_args_hash_check",
    sql`length(${table.argsSha256}) = 64 AND ${table.argsSha256} NOT GLOB '*[^0-9a-f]*'`,
  ),
  check(
    "ai_chat_tool_receipts_metadata_check",
    sql`length(${table.providerToolCallId}) BETWEEN 1 AND 240 AND length(${table.toolName}) BETWEEN 1 AND 120 AND length(${table.operation}) BETWEEN 1 AND 120 AND length(${table.targetKey}) BETWEEN 1 AND 1400`,
  ),
  check(
    "ai_chat_tool_receipts_entity_check",
    sql`${table.entityId} IS NULL OR ${table.entityType} IS NOT NULL`,
  ),
]);

export const aiChatToolCalls = sqliteTable("ai_chat_tool_calls", {
  id: text("id").primaryKey(),
  userId: text("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  chatId: text("chat_id").notNull().references(() => aiChats.id, { onDelete: "cascade" }),
  userMessageId: text("user_message_id").notNull().references(() => aiChatMessages.id, { onDelete: "cascade" }),
  assistantAttemptId: text("assistant_attempt_id").notNull().references(
    () => aiChatAssistantAttempts.id,
    { onDelete: "cascade" },
  ),
  providerToolCallId: text("provider_tool_call_id").notNull(),
  toolName: text("tool_name").notNull(),
  argsJson: text("args_json").notNull(),
  argsSha256: text("args_sha256").notNull(),
  status: text("status").notNull(),
  resultJson: text("result_json"),
  errorCode: text("error_code"),
  receiptId: text("receipt_id").references(
    () => aiChatToolMutationReceipts.id,
    { onDelete: "cascade" },
  ),
  createdAt: text("created_at").notNull(),
  completedAt: text("completed_at"),
}, (table) => [
  index("idx_chat_tools_user_message").on(table.userMessageId),
  index("idx_chat_tools_chat").on(table.chatId),
  uniqueIndex("idx_ai_chat_tool_calls_attempt_provider_call")
    .on(table.assistantAttemptId, table.providerToolCallId),
  index("idx_ai_chat_tool_calls_user_chat_created")
    .on(table.userId, table.chatId, table.createdAt),
  index("idx_ai_chat_tool_calls_receipt")
    .on(table.receiptId),
  check(
    "ai_chat_tool_calls_status_check",
    sql`${table.status} IN ('received', 'succeeded', 'committed', 'replayed', 'rejected', 'failed')`,
  ),
  check(
    "ai_chat_tool_calls_args_json_check",
    sql`json_valid(${table.argsJson}) AND length(${table.argsJson}) <= 4096`,
  ),
  check(
    "ai_chat_tool_calls_result_json_check",
    sql`${table.resultJson} IS NULL OR (json_valid(${table.resultJson}) AND length(${table.resultJson}) <= 8192)`,
  ),
  check(
    "ai_chat_tool_calls_args_hash_check",
    sql`length(${table.argsSha256}) = 64 AND ${table.argsSha256} NOT GLOB '*[^0-9a-f]*'`,
  ),
  check(
    "ai_chat_tool_calls_metadata_check",
    sql`length(${table.providerToolCallId}) BETWEEN 1 AND 240 AND length(${table.toolName}) BETWEEN 1 AND 120`,
  ),
]);

export const aiChatVocabularyWriteProposals = sqliteTable("ai_chat_vocabulary_write_proposals", {
  id: text("id").primaryKey(),
  userId: text("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  chatId: text("chat_id").notNull().references(() => aiChats.id, { onDelete: "cascade" }),
  userMessageId: text("user_message_id").notNull().references(
    () => aiChatMessages.id,
    { onDelete: "cascade" },
  ),
  assistantMessageId: text("assistant_message_id").notNull().references(
    () => aiChatMessages.id,
    { onDelete: "cascade" },
  ),
  originAttemptId: text("origin_attempt_id").notNull().references(
    () => aiChatAssistantAttempts.id,
    { onDelete: "cascade" },
  ),
  originToolCallId: text("origin_tool_call_id").notNull().references(
    () => aiChatToolCalls.id,
    { onDelete: "cascade" },
  ),
  operation: text("operation").notNull(),
  targetKey: text("target_key").notNull(),
  mutationInputJson: text("mutation_input_json").notNull(),
  mutationInputSha256: text("mutation_input_sha256").notNull(),
  publicJson: text("public_json").notNull(),
  status: text("status").notNull(),
  resultJson: text("result_json"),
  errorCode: text("error_code"),
  receiptId: text("receipt_id").references(
    () => aiChatToolMutationReceipts.id,
    { onDelete: "set null" },
  ),
  createdAt: text("created_at").notNull(),
  updatedAt: text("updated_at").notNull(),
  decidedAt: text("decided_at"),
}, (table) => [
  uniqueIndex("idx_ai_chat_write_proposals_attempt_operation_target")
    .on(table.originAttemptId, table.operation, table.targetKey),
  uniqueIndex("idx_ai_chat_write_proposals_origin_call")
    .on(table.originToolCallId),
  index("idx_ai_chat_write_proposals_user_chat_assistant_created")
    .on(table.userId, table.chatId, table.assistantMessageId, table.createdAt),
  index("idx_ai_chat_write_proposals_receipt").on(table.receiptId),
  check(
    "ai_chat_write_proposals_status_check",
    sql`${table.status} IN ('pending', 'committed', 'cancelled', 'conflict')`,
  ),
  check(
    "ai_chat_write_proposals_input_json_check",
    sql`json_valid(${table.mutationInputJson}) AND length(${table.mutationInputJson}) <= 4096`,
  ),
  check(
    "ai_chat_write_proposals_public_json_check",
    sql`json_valid(${table.publicJson}) AND length(${table.publicJson}) <= 4096`,
  ),
  check(
    "ai_chat_write_proposals_result_json_check",
    sql`${table.resultJson} IS NULL OR (json_valid(${table.resultJson}) AND length(${table.resultJson}) <= 8192)`,
  ),
  check(
    "ai_chat_write_proposals_input_hash_check",
    sql`length(${table.mutationInputSha256}) = 64 AND ${table.mutationInputSha256} NOT GLOB '*[^0-9a-f]*'`,
  ),
  check(
    "ai_chat_write_proposals_metadata_check",
    sql`length(${table.operation}) BETWEEN 1 AND 120 AND length(${table.targetKey}) BETWEEN 1 AND 1400`,
  ),
  check(
    "ai_chat_write_proposals_lifecycle_check",
    sql`(
      ${table.status} = 'pending'
      AND ${table.resultJson} IS NULL
      AND ${table.errorCode} IS NULL
      AND ${table.receiptId} IS NULL
      AND ${table.decidedAt} IS NULL
    ) OR (
      ${table.status} = 'committed'
      AND ${table.resultJson} IS NOT NULL
      AND ${table.errorCode} IS NULL
      AND ${table.receiptId} IS NOT NULL
      AND ${table.decidedAt} IS NOT NULL
    ) OR (
      ${table.status} = 'cancelled'
      AND ${table.resultJson} IS NULL
      AND ${table.errorCode} IS NULL
      AND ${table.receiptId} IS NULL
      AND ${table.decidedAt} IS NOT NULL
    ) OR (
      ${table.status} = 'conflict'
      AND ${table.errorCode} IS NOT NULL
      AND ${table.receiptId} IS NULL
      AND ${table.decidedAt} IS NOT NULL
    )`,
  ),
]);

export const phrasePracticeState = sqliteTable("phrase_practice_state", {
  userId: text("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  phraseId: text("phrase_id").notNull().references(() => phrases.id, { onDelete: "cascade" }),
  practiceCount: integer("practice_count").notNull(),
  againCount: integer("again_count").notNull().default(0),
  hardCount: integer("hard_count").notNull().default(0),
  goodCount: integer("good_count").notNull().default(0),
  easyCount: integer("easy_count").notNull().default(0),
  lastErrorContext: text("last_error_context").notNull().default(""),
  lastRating: text("last_rating").notNull(),
  lastPracticedAt: text("last_practiced_at").notNull(),
  nextReviewAt: text("next_review_at").notNull(),
  fsrsState: integer("fsrs_state").notNull(),
  fsrsStability: real("fsrs_stability").notNull(),
  fsrsDifficulty: real("fsrs_difficulty").notNull(),
  fsrsReps: integer("fsrs_reps").notNull(),
  fsrsLapses: integer("fsrs_lapses").notNull(),
  fsrsScheduledDays: integer("fsrs_scheduled_days").notNull(),
  fsrsLearningStep: integer("fsrs_learning_step").notNull(),
  fsrsScheduleStatus: text("fsrs_schedule_status").notNull(),
  updatedAt: text("updated_at").notNull(),
}, (table) => [
  primaryKey({ columns: [table.userId, table.phraseId] }),
  index("idx_phrase_practice_state_phrase_user").on(table.phraseId, table.userId),
  index("idx_phrase_practice_state_user_due").on(table.userId, table.nextReviewAt, table.phraseId),
  check(
    "phrase_practice_state_counts_check",
    sql`${table.practiceCount} > 0 AND ${table.againCount} >= 0 AND ${table.hardCount} >= 0 AND ${table.goodCount} >= 0 AND ${table.easyCount} >= 0 AND ${table.practiceCount} = ${table.againCount} + ${table.hardCount} + ${table.goodCount} + ${table.easyCount}`,
  ),
  check(
    "phrase_practice_state_rating_check",
    sql`${table.lastRating} IN ('again', 'hard', 'good', 'easy')`,
  ),
  check(
    "phrase_practice_state_error_context_check",
    sql`length(${table.lastErrorContext}) <= 200`,
  ),
  check(
    "phrase_practice_state_fsrs_state_check",
    sql`${table.fsrsState} BETWEEN 0 AND 3`,
  ),
  check(
    "phrase_practice_state_fsrs_bounds_check",
    sql`${table.fsrsStability} >= 0 AND ${table.fsrsDifficulty} BETWEEN 0 AND 10 AND ${table.fsrsReps} >= 0 AND ${table.fsrsLapses} >= 0 AND ${table.fsrsScheduledDays} >= 0 AND ${table.fsrsLearningStep} >= 0`,
  ),
  check(
    "phrase_practice_state_schedule_status_check",
    sql`${table.fsrsScheduleStatus} IN ('new', 'learning', 'review')`,
  ),
]);

export const phrasePracticeEvents = sqliteTable("phrase_practice_events", {
  id: text("id").primaryKey(),
  userId: text("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  phraseId: text("phrase_id").notNull().references(() => phrases.id, { onDelete: "cascade" }),
  rating: text("rating").notNull(),
  errorContext: text("error_context").notNull().default(""),
  practicedAt: text("practiced_at").notNull(),
}, (table) => [
  index("idx_phrase_practice_events_phrase_user").on(table.phraseId, table.userId),
  index("idx_phrase_practice_events_user_phrase_time")
    .on(table.userId, table.phraseId, sql`${table.practicedAt} DESC`, sql`${table.id} DESC`),
  index("idx_practice_events_progress")
    .on(table.userId, table.practicedAt, table.id, table.phraseId, table.rating),
  check(
    "phrase_practice_events_rating_check",
    sql`${table.rating} IN ('again', 'hard', 'good', 'easy')`,
  ),
  check(
    "phrase_practice_events_error_context_check",
    sql`length(${table.errorContext}) <= 200 AND (${table.rating} IN ('again', 'hard') OR ${table.errorContext} = '')`,
  ),
]);

export const progressSettings = sqliteTable("progress_settings", {
  userId: text("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  learningLanguage: text("learning_language").notNull().default("en"),
  goal: integer("goal").notNull().default(5),
  leagueAlias: text("league_alias"),
  leagueShareName: integer("league_share_name", { mode: "boolean" }).notNull().default(false),
}, table => [
  primaryKey({ columns: [table.userId, table.learningLanguage] }),
  index("idx_progress_settings_members").on(table.learningLanguage, table.leagueAlias).where(sql`${table.leagueAlias} IS NOT NULL`),
  uniqueIndex("idx_progress_settings_alias").on(table.leagueAlias).where(sql`${table.leagueAlias} IS NOT NULL`),
  check("progress_goal", sql`${table.goal} IN (5, 10, 20)`),
  check("progress_league_share_name", sql`${table.leagueShareName} IN (0, 1)`),
  check("progress_personal", sql`${table.userId} NOT GLOB 'demo:*'`),
]);

export const progressAwards = sqliteTable("progress_awards", {
  learningLanguage: text("learning_language").notNull().default("en"),
  userId: text("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  track: text("track").notNull(),
  stars: integer("stars").notNull(),
  level: integer("level").notNull().default(0),
}, table => [
  primaryKey({ columns: [table.userId, table.learningLanguage, table.track] }),
  check("award_track", sql`${table.track} IN ('saved', 'reviews', 'learned', 'listened', 'videos', 'words')`),
  check("award_stars", sql`${table.stars} IN (1, 2, 3)`),
  check("award_level", sql`typeof(${table.level}) = 'integer' AND ${table.level} >= 0`),
  check("award_personal", sql`${table.userId} NOT GLOB 'demo:*'`),
]);

export const progressPlaybackDays = sqliteTable("progress_playback_days", {
  learningLanguage: text("learning_language").notNull().default("en"),
  userId: text("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  day: text("day").notNull(),
}, table => [
  primaryKey({ columns: [table.userId, table.learningLanguage, table.day] }),
  check("playback_day_personal", sql`${table.userId} NOT GLOB 'demo:*'`),
]);

export const progressListens = sqliteTable("progress_listens", {
  userId: text("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  phraseId: text("phrase_id").notNull().references(() => phrases.id, { onDelete: "cascade" }),
}, table => [
  primaryKey({ columns: [table.userId, table.phraseId] }),
  index("idx_progress_listens_phrase").on(table.phraseId),
  check("listen_personal", sql`${table.userId} NOT GLOB 'demo:*'`),
]);

export const billingSources = sqliteTable("billing_sources", {
  provider: text("provider").notNull(),
  externalId: text("external_id").notNull(),
  userId: text("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  revision: integer("revision").notNull(),
  plan: text("plan").notNull(),
  status: text("status").notNull(),
  periodEnd: integer("period_end").notNull(),
  nextPlan: text("next_plan"),
}, table => [
  primaryKey({ columns: [table.provider, table.externalId] }),
  index("idx_billing_sources_user").on(table.userId),
  check("billing_plan", sql`${table.plan} IN ('chrome','core','pro')`),
  check("billing_status", sql`${table.status} IN ('active','canceling','grace','revoked')`),
  check("billing_next", sql`${table.nextPlan} IN ('chrome','core','pro')`),
]);

export const accessGifts = sqliteTable("access_gifts", {
  userId: text("user_id").primaryKey().references(() => users.id, { onDelete: "cascade" }),
  plan: text("plan").notNull(),
  until: integer("until"),
}, table => [check("gift_plan", sql`${table.plan} IN ('chrome','core','pro')`)]);

export const usageLimits = sqliteTable("usage_limits", {
  userId: text("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  metric: text("metric").notNull(),
  allowance: integer("allowance").notNull(),
}, table => [
  primaryKey({ columns: [table.userId, table.metric] }),
  check("usage_allowance", sql`${table.allowance} >= 0`),
]);

export const usageCounters = sqliteTable("usage_counters", {
  userId: text("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  metric: text("metric").notNull(),
  period: integer("period").notNull(),
  generation: text("generation").notNull(),
  used: integer("used").notNull(),
}, table => [
  primaryKey({ columns: [table.userId, table.metric, table.period] }),
  check("usage_count", sql`${table.used} >= 0`),
]);

export const dictationUsage = sqliteTable("dictation_usage", {
  id: text("id").primaryKey(),
  userId: text("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  audioMonth: text("audio_month").notNull(),
  samples: integer("samples").notNull(),
  microUsdPerMinute: integer("micro_usd_per_minute").notNull(),
  sentMonth: text("sent_month"),
  sentCharacters: integer("sent_characters"),
}, table => [
  index("idx_dictation_usage_user").on(table.userId),
  check("dictation_samples", sql`${table.samples} > 0`),
  check("dictation_price", sql`${table.microUsdPerMinute} >= 0`),
  check("dictation_characters", sql`${table.sentCharacters} > 0`),
  check("dictation_sent", sql`(${table.sentMonth} IS NULL) = (${table.sentCharacters} IS NULL)`),
]);

export const dailyExamples = sqliteTable("daily_examples", {
  userId: text("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  period: integer("period").notNull(),
  reference: text("reference").notNull(),
}, table => [primaryKey({ columns: [table.userId, table.period, table.reference] })]);

export const accessAudit = sqliteTable("access_audit", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  userId: text("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  actor: text("actor").notNull(),
  at: integer("at").notNull(),
  action: text("action").notNull(),
  details: text("details").notNull(),
  reason: text("reason").notNull(),
}, table => [
  index("idx_access_audit_user").on(table.userId, table.id),
  uniqueIndex("idx_access_reset_operation")
    .on(table.userId, table.actor, sql`json_extract(${table.details}, '$.operationId')`)
    .where(sql`${table.action} = 'reset'`),
]);

export const aiReplySlots = sqliteTable("ai_reply_slots", {
  id: text("id").primaryKey(),
  userId: text("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  period: integer("period").notNull(),
  attemptId: text("attempt_id").references(() => aiChatAssistantAttempts.id, { onDelete: "cascade" }),
  expiresAt: integer("expires_at").notNull(),
}, table => [
  index("idx_reply_slots_period").on(table.userId, table.period),
  uniqueIndex("idx_reply_slot_attempt").on(table.attemptId),
]);

export const progressChatStart = sqliteTable("progress_chat_start", {
  learningLanguage: text("learning_language").notNull().default("en"),
  userId: text("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  priorUses: integer("prior_uses").notNull(),
}, table => [
  primaryKey({ columns: [table.userId, table.learningLanguage] }),
  check("chat_start_uses", sql`${table.priorUses} >= 0`),
  check("chat_start_personal", sql`${table.userId} NOT GLOB 'demo:*'`),
]);

export const progressChatWords = sqliteTable("progress_chat_words", {
  learningLanguage: text("learning_language").notNull().default("en"),
  userId: text("user_id").notNull(),
  day: text("day").notNull(),
  fingerprint: text("fingerprint").notNull(),
}, table => [
  primaryKey({ columns: [table.userId, table.learningLanguage, table.day, table.fingerprint] }),
  foreignKey({
    columns: [table.userId, table.learningLanguage],
    foreignColumns: [progressChatStart.userId, progressChatStart.learningLanguage],
  }).onDelete("cascade"),
]);

export const specialBadgeEvents = sqliteTable("special_badge_events", {
  sequence: integer("sequence").primaryKey({ autoIncrement: true }),
  eventId: text("event_id").notNull().unique(),
  userId: text("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  badgeId: text("badge_id").notNull(),
  eventType: text("event_type").notNull(),
  createdAt: text("created_at").notNull(),
  countAfter: integer("count_after").notNull(),
  occurrence: text("occurrence"),
  referenceId: text("reference_id"),
  operationId: text("operation_id").unique(),
  actor: text("actor"),
  reason: text("reason"),
  leaseId: text("lease_id"),
  leaseUntil: integer("lease_until"),
  acknowledgedAt: text("acknowledged_at"),
}, table => [
  uniqueIndex("idx_badge_occurrence").on(table.userId, table.badgeId, table.occurrence),
  uniqueIndex("idx_badge_correction").on(table.referenceId, table.eventType),
  index("idx_special_badge_holders").on(table.badgeId, table.userId, table.sequence),
  check("badge_personal", sql`${table.userId} NOT GLOB 'demo:*'`),
  check("badge_type", sql`${table.eventType} IN ('badge.awarded.v1', 'badge.revoked.v1')`),
  check("badge_count", sql`${table.countAfter} >= 0`),
  check("badge_audit", sql`(${table.actor} IS NULL) = (${table.operationId} IS NULL)
    AND (${table.reason} IS NULL) = (${table.operationId} IS NULL)`),
  check("badge_source", sql`(${table.occurrence} IS NOT NULL AND ${table.referenceId} IS NULL AND ${table.eventType} = 'badge.awarded.v1')
    OR (${table.occurrence} IS NULL AND ${table.referenceId} IS NOT NULL AND ${table.operationId} IS NOT NULL)`),
]);
