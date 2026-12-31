import type { VocabularyMeaning } from "../../vocabulary/contracts.ts";
import type { VocabularyPracticeItem } from "../../vocabulary/practice-reader.ts";
import type { AiChatTerminalTelemetry } from "../terminal-telemetry.ts";

export type AiChatMeaning = VocabularyMeaning;

export type AiChatPracticeItem = VocabularyPracticeItem;

export type AiChatMessage = {
  id: string;
  role: "user" | "assistant";
  sequence: number;
  content: string;
  status: "complete" | "pending" | "failed";
  practiceContext: unknown;
  clientMessageId: string;
  provider: string | null;
  model: string | null;
  usage: unknown;
  errorCode: string | null;
  terminal: AiChatTerminalTelemetry | null;
  createdAt: string;
  updatedAt: string;
};

export type AiChatSummary = {
  id: string;
  title: string;
  explanationLanguage: string;
  targetCount: number;
  messageCount: number;
  preview: string;
  createdAt: string;
  updatedAt: string;
};

export type AiChatDetail = AiChatSummary & {
  targets: AiChatPracticeItem[];
  messages: AiChatMessage[];
};

export type AiChatCanonicalMessage = Pick<
  AiChatMessage,
  "id" | "role" | "sequence" | "content" | "clientMessageId"
>;

export type AiChatAssistantAttempt = {
  id: string;
  attemptNumber: number;
  status: "pending" | "complete" | "failed" | "expired";
  leaseExpiresAt: string;
  configuredProvenance: AiChatConfiguredProvenance;
  errorCode: string | null;
  terminal: AiChatTerminalTelemetry | null;
  createdAt: string;
  updatedAt: string;
};

export type AiChatConfiguredProvenance = {
  provider: string;
  model: string;
};

export type AiChatTurn = {
  state: "created" | "existing" | "retrying";
  user: AiChatMessage;
  assistant: AiChatMessage;
  attempt: AiChatAssistantAttempt | null;
};
