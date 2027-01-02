import { languageFilter } from "../../learning-context.ts";
import { AI_CHAT_LIMITS, isMeaningMode, type AiChatTargetInput } from "../contracts.ts";
import {
  VocabularyPracticeReaderError,
  type VocabularyPracticeTargetDraft as TargetDraft,
} from "../../vocabulary/practice-reader.ts";
import type { RepositoryContext } from "./context.ts";
import { requireOwnedChat } from "./chat-access.ts";
import { touchChat } from "./chat-activity.ts";
import { cleanSingleLine } from "./chat-text.ts";
import { repositoryError } from "./errors.ts";

export type CreatedTargetDraft = TargetDraft & { id: string };

async function resolveTarget(
  practiceReader: RepositoryContext["practiceReader"],
  userId: string,
  input: AiChatTargetInput,
): Promise<TargetDraft> {
  const meaningMode: unknown = input.meaningMode;
  if (!isMeaningMode(meaningMode)) {
    repositoryError("invalid_target", "Unsupported meaning mode.");
  }
  if (input.source === "ad_hoc") {
    const text = cleanSingleLine(input.text);
    if (
      !text
      || [...text].length > AI_CHAT_LIMITS.targetTextCharacters
      || meaningMode === "selected"
    ) {
      repositoryError("invalid_target", "Invalid ad-hoc target.");
    }
    return {
      phraseId: null,
      text,
      meaningMode,
      selectedMeaningId: null,
      selectedMeaningSnapshot: "",
    };
  }

  try {
    return await practiceReader.resolveSavedTarget(userId, {
      phraseId: input.phraseId,
      meaningMode,
      selectedMeaningId: input.selectedMeaningId,
    });
  } catch (error) {
    if (error instanceof VocabularyPracticeReaderError) {
      repositoryError(error.code, error.message);
    }
    throw error;
  }
}

export async function resolveTargets(
  practiceReader: RepositoryContext["practiceReader"],
  userId: string,
  targets: readonly AiChatTargetInput[],
) {
  if (targets.length > AI_CHAT_LIMITS.targetCount) {
    repositoryError("target_limit", "Too many practice targets.");
  }
  const resolved: TargetDraft[] = [];
  // Resolved one by one on purpose: the first invalid target decides the error, deterministically.
  for (const target of targets) resolved.push(await resolveTarget(practiceReader, userId, target)); // NOSONAR
  return resolved;
}

const insertTarget = `
  INSERT INTO ai_chat_practice_items (
    id, chat_id, phrase_id, text_snapshot, meaning_mode, selected_meaning_id,
    selected_meaning_snapshot, created_at, updated_at
  )
`;

function targetValues(chatId: string, target: CreatedTargetDraft, timestamp: string) {
  return [
    target.id, chatId, target.phraseId, target.text, target.meaningMode,
    target.selectedMeaningId, target.selectedMeaningSnapshot, timestamp, timestamp,
  ];
}

// The account limit may have prevented creation of the parent in this batch.
export function createTargetInsert(
  db: D1Database,
  userId: string,
  chatId: string,
  target: CreatedTargetDraft,
  timestamp: string,
) {
  return db.prepare(`
    ${insertTarget}
    SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?
    WHERE EXISTS (SELECT 1 FROM ai_chats WHERE id = ? AND user_id = ? AND ${languageFilter("ai_chats")})
  `).bind(...targetValues(chatId, target, timestamp), chatId, userId);
}

export async function replacePracticeItems(
  { db, now, createId, practiceReader }: RepositoryContext,
  userId: string,
  chatId: string,
  inputs: readonly AiChatTargetInput[],
) {
  await requireOwnedChat(db, userId, chatId);
  const targets = await resolveTargets(practiceReader, userId, inputs);
  const timestamp = now();
  await db.batch([
    db.prepare(`
      DELETE FROM ai_chat_practice_items
      WHERE chat_id = ?
        AND EXISTS (
          SELECT 1 FROM ai_chats WHERE ai_chats.id = ? AND ai_chats.user_id = ? AND ${languageFilter("ai_chats")}
        )
    `).bind(chatId, chatId, userId),
    ...targets.map((target) => db.prepare(`${insertTarget} VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`)
      .bind(...targetValues(chatId, { ...target, id: createId("target") }, timestamp))),
    touchChat(db, userId, chatId, timestamp),
  ]);
  return practiceReader.readCurrentItems(userId, chatId);
}
