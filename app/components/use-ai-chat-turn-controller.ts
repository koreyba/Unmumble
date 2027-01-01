"use client";

import { useMemo, useState } from "react";
import {
  aiChatUiMessageText,
  isAiChatTurnBlocked,
  type AiChatClientDetail,
  type AiChatOutboundTurn,
} from "@/lib/ai-chat/client";
import { exerciseAnswerId } from "@/lib/ai-chat/exercise/protocol";
import { trimDraft, type ChatDraft, type UpdateDraft } from "@/lib/dictation/draft";
import { useTurnState } from "./ai-chat/use-turn-state";
import { useTurnRecovery, type ChatRefresh } from "./ai-chat/use-turn-recovery";
import { useTurnTransport } from "./ai-chat/use-turn-transport";

export type { AiChatRefreshOptions } from "./ai-chat/use-turn-recovery";

type TurnControllerOptions = {
  chat: AiChatClientDetail;
  draft: ChatDraft;
  generationConfigured: boolean;
  onDraftChange: UpdateDraft;
  onFollowLatest: () => void;
  refresh: ChatRefresh;
};

export function useAiChatTurnController({
  chat,
  draft,
  generationConfigured,
  onDraftChange,
  onFollowLatest,
  refresh,
}: TurnControllerOptions) {
  const state = useTurnState(chat, draft, onDraftChange);
  const {
    activeClientMessageId, activeClientMessageIdState, beginAttempt,
    effectiveCanonicalPendingClientMessageId, updateDraft,
    turnControlError, turnRecoveryNotice, unverifiedReply,
    recoverableOutbound, setRecoverableOutbound,
  } = state;
  const { cancelling, cancelPendingTurn, recover } = useTurnRecovery(chat, refresh, state);
  const { activity, busy, error, messages, retrySavedReply, sendMessage, clearError, status, stop } = useTurnTransport(chat, refresh, state, recover);

  // Only a turn started in this conversation may request local synthesis.
  // Recovery can deliver the saved reply before the SDK has finished streaming.
  const [speechTurn, setSpeechTurn] = useState<{ id: string; baseline: string | null } | null>(null);
  const freshReplyId = useMemo(() => speechTurn && chat.messages.find(message =>
    message.role === "assistant" && message.status === "complete"
    && message.clientMessageId === speechTurn.id && message.updatedAt !== speechTurn.baseline
  )?.id, [chat.messages, speechTurn]);

  const turnBusy = isAiChatTurnBlocked({
    streamBusy: busy,
    canonicalPendingClientMessageId: effectiveCanonicalPendingClientMessageId,
    activeClientMessageId: activeClientMessageIdState,
    cancelling,
  });
  const latestMessage = messages[messages.length - 1];
  const hasRetryableAssistantFailure = latestMessage?.role === "assistant"
    && latestMessage.metadata?.status === "failed";

  function begin(clientMessageId: string, retrying: boolean, outbound?: AiChatOutboundTurn) {
    // Refuse a second synchronous activation before React has rendered the busy state.
    if (turnBusy || activeClientMessageId.current || !generationConfigured) return false;
    beginAttempt(clientMessageId, retrying, outbound);
    setSpeechTurn({ id: clientMessageId, baseline: state.baselineTime(clientMessageId) });
    clearError();
    onFollowLatest();
    return true;
  }

  function sendNewMessage({ clientMessageId, text }: AiChatOutboundTurn) {
    return sendMessage({ id: clientMessageId, role: "user", parts: [{ type: "text", text }] });
  }

  async function sendDraft(input: ChatDraft | { messageId: string; answer: string }) {
    const exercise = "answer" in input;
    const { text, voice } = trimDraft(exercise ? { text: input.answer } : input);
    if (!text) return;
    const clientMessageId = exercise ? exerciseAnswerId(input.messageId) : voice?.at(-1)?.id ?? crypto.randomUUID();
    const outbound = { clientMessageId, text, voice };
    if (!begin(clientMessageId, false, outbound)) return;
    if (!exercise) updateDraft("");
    await sendNewMessage(outbound);
  }

  async function retry(clientMessageId: string) {
    const message = messages.find(item => item.role === "user" && item.id === clientMessageId);
    if (!message || !begin(clientMessageId, true)) return;
    await sendMessage({ text: aiChatUiMessageText(message), messageId: message.id });
  }

  async function retryRecoverableOutbound() {
    const outbound = recoverableOutbound;
    if (!outbound || !begin(outbound.clientMessageId, true, outbound)) return;
    setRecoverableOutbound(null);
    if (messages.some(item => item.role === "user" && item.id === outbound.clientMessageId)) {
      await sendMessage({ text: outbound.text, messageId: outbound.clientMessageId });
    } else {
      await sendNewMessage(outbound);
    }
  }

  function stopPendingTurn() {
    setSpeechTurn(null);
    stop();
    void cancelPendingTurn();
  }

  return {
    activity: cancelling || !busy ? null : activity ?? "waiting",
    activeTurnId: activeClientMessageIdState,
    cancelling,
    error,
    hasRetryableAssistantFailure,
    freshReplyId,
    messages,
    recoverableOutbound,
    retry,
    retryRecoverableOutbound,
    savedReplyCheck: unverifiedReply && { checking: unverifiedReply.checking, retry: retrySavedReply },
    sendDraft,
    status,
    stopPendingTurn,
    turnBusy,
    turnControlError,
    turnRecoveryNotice,
    updateDraft,
    waitingForResponse: Boolean(activeClientMessageIdState),
  };
}
