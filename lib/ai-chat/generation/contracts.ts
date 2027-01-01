import type { streamText, toUIMessageStream, ToolSet } from "ai";
import type { VoicePreference } from "../../chat-audio/contract.ts";
import type { ChatActivityReporter } from "../activity/server.ts";
import type { AiChatErrorCode } from "../contracts.ts";
import type { AiChatPrompt } from "../prompts/vocabulary-practice.ts";
import type { AiChatRuntime } from "../runtime.ts";
import type { AiChatTerminalTelemetry } from "../terminal-telemetry.ts";

export type AiChatPendingAssistantTurn = {
  id: string;
};

export type AiChatGenerationUsage = {
  inputTokens: number | null;
  outputTokens: number | null;
  totalTokens: number | null;
  configuredModel: string;
  promptId: string;
  promptVersion: string;
  routedProviders: string[];
  cost: number | null;
  upstreamInferenceCost: number | null;
};

export type AiChatGenerationTerminalTelemetry = AiChatTerminalTelemetry & {
  elapsedMs: number;
};

export type AiChatGenerationRepository = {
  completePendingAssistant(input: {
    assistantId: string;
    text: string;
    provider: string;
    model: string;
    usage: AiChatGenerationUsage;
    terminal: AiChatGenerationTerminalTelemetry;
  }): Promise<boolean>;
  failPendingAssistant(input: {
    assistantId: string;
    errorCode: AiChatErrorCode;
    terminal: AiChatGenerationTerminalTelemetry;
  }): Promise<void>;
};

export type AiChatGenerationInput = {
  prompt: AiChatPrompt;
  audio?: VoicePreference;
  pendingAssistant: AiChatPendingAssistantTurn;
  runtime: AiChatRuntime;
  tools: ToolSet;
  repository: AiChatGenerationRepository;
  previewText?: boolean;
  activity?: ChatActivityReporter;
  abortSignal?: AbortSignal;
};

export type AiChatGenerationDependencies = {
  streamText: typeof streamText;
  toUIMessageStream: typeof toUIMessageStream;
  now?: () => number;
  scheduleTimeout?: typeof setTimeout;
  clearScheduledTimeout?: typeof clearTimeout;
};
