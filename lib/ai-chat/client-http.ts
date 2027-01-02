import { studyFetch } from "../learning-language.ts";
import type { AiChatClientDetail, AiChatClientSummary, AiChatUiMetadata } from "./client.ts";

type ApiError = { error?: string | { code?: string } };

function responseIncompleteMessage(terminal: AiChatUiMetadata["terminal"]) {
  switch (terminal?.finishReason) {
    case "length":
      return "The model reached its response limit before finishing. Some changes may already be saved. Press Retry, or check your cards before you send a shorter request.";
    case "content-filter":
      return "The provider stopped this response because of its safety filter. Some changes may already be saved. Check your cards before you rephrase the request.";
    case "tool-calls":
      return "The model stopped before it finished the requested vocabulary action. Some changes may already be saved. Press Retry.";
    case "error":
      return "The provider ended this response with an error. Some changes may already be saved. Press Retry.";
    default:
      return "The provider ended the response before it was complete. Some changes may already be saved. Press Retry.";
  }
}

export function aiChatApiError(
  payload: ApiError,
  fallback: string,
  terminal: AiChatUiMetadata["terminal"] = null,
) {
  if (typeof payload.error === "string") return payload.error;
  switch (payload.error?.code) {
    case "not_configured":
      return "AI generation is not configured.";
    case "provider_timeout":
      return "The model timed out. Some changes may already be saved. Press Retry.";
    case "provider_rate_limited":
      return "The AI usage limit has been reached. Try again later.";
    case "turn_in_progress":
      return "Another message is still being answered in this chat.";
    case "provider_failed":
      return "The model could not answer. Some changes may already be saved. Press Retry.";
    case "empty_response":
      return "The model returned an empty response. Some changes may already be saved. Press Retry.";
    case "response_incomplete":
      return responseIncompleteMessage(terminal);
    case "generation_cancelled":
      return "You stopped this response. Some changes may already be saved. Press Retry.";
    case "generation_interrupted":
      return "The live connection was interrupted before the response was saved. Some changes may already be saved. Press Retry.";
    case "tool_timeout":
      return "The chat action timed out. Some changes may already be saved. Press Retry.";
    case "tool_failed":
      return "The chat action failed. Some changes may already be saved. Press Retry.";
    case "tool_budget_exceeded":
      return "This request needed more vocabulary lookups than one response can safely run. Nothing was changed. Split it into smaller requests.";
    case "conflict":
      return "This turn is already being processed. Reopen the chat.";
    case "chat_limit_reached":
      return "chat.accountLimit";
    default:
      return fallback;
  }
}

export async function requestAiChatJson<T>(
  input: RequestInfo | URL,
  init?: RequestInit,
): Promise<T> {
  const response = await studyFetch(input, {
    cache: "no-store",
    credentials: "same-origin",
    ...init,
    headers: init?.body
      ? { "Content-Type": "application/json", ...init.headers }
      : init?.headers,
  });
  const body = await response.json().catch(() => null) as (T & ApiError) | null;
  if (!response.ok || !body || body.error) {
    throw new Error(aiChatApiError(body ?? {}, "The request could not be completed."));
  }
  return body;
}

// Validate the fields used for rendering before scheduling any state updates.
// An exception inside the next React render would escape the request's catch.
function hasChatHeader(chat: AiChatClientSummary) {
  return typeof chat?.id === "string" && typeof chat.title === "string"
    && (chat.preview == null || typeof chat.preview === "string");
}

export async function loadChatList(signal?: AbortSignal) {
  const list = await requestAiChatJson<{
    chats: AiChatClientSummary[];
    nativeLanguage?: string;
    generationConfigured: boolean;
    dictationProvider?: string | null;
    localDictation?: { model: string; native: string };
  }>("/api/ai/chats", { signal });
  if (!Array.isArray(list.chats) || !list.chats.every(hasChatHeader)) {
    throw new Error("Could not load practice chats.");
  }
  const local = list.localDictation;
  const native = local?.model === "tinyasr-v10" && typeof local.native === "string" && local.native;
  return { ...list,
    nativeLanguage: typeof list.nativeLanguage === "string" ? list.nativeLanguage : native || undefined,
    dictationProvider: native ? "TinyASR" : list.dictationProvider,
    dictationLanguage: native || undefined };
}

export async function requestChatDetail(input: string, init?: RequestInit) {
  const result = await requestAiChatJson<{ chat: AiChatClientDetail }>(input, init);
  const { chat } = result;
  if (!hasChatHeader(chat)
      || !Array.isArray(chat.messages)
      || !chat.messages.every(message => typeof message?.id === "string" && typeof message.content === "string")
      || !Array.isArray(chat.targets)) {
    throw new Error("Could not open this chat.");
  }
  return result;
}
