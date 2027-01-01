import { useChat } from "@ai-sdk/react";
import { DefaultChatTransport } from "ai";
import { useEffect, useMemo, useRef, useState } from "react";
import {
  prepareAiChatMessageRequest,
  shouldRecoverAiChatFinishedStream,
  shouldSettleAiChatStreamFromCanonical,
  toAiChatUiMessages,
  type AiChatClientDetail,
  type AiChatUiMessage,
} from "@/lib/ai-chat/client";
import { isChatActivity, type ChatActivity } from "@/lib/ai-chat/activity/contract";
import { observeCanonicalMessages } from "@/lib/ai-chat/canonical-sync";
import { useTranslate } from "@/app/components/interface-language";
import { localTime } from "@/app/components/subscription-panel";
import { getBrowserTimeZone } from "@/app/components/workspace/practice-memory-client";
import type { ChatRefresh } from "./use-turn-recovery";
import type { TurnState } from "./use-turn-state";

// The transport surfaces a rejected POST as an Error containing its response body.
// Only an explicit pre-generation denial rules out an uncertain delivery.
function messageDenial(error: Error) {
  try {
    const data = JSON.parse(error.message);
    if (data?.code === "plan_required") return { code: "plan_required" as const };
    if (data?.code === "quota_exhausted" && Number.isSafeInteger(data.resetAt)
        && data.resetAt > 0 && data.resetAt <= 8640000000000000) {
      return { code: "quota_exhausted" as const, resetAt: data.resetAt as number };
    }
  } catch { /* Network and stream errors still require canonical recovery. */ }
  return null;
}

export function useTurnTransport(
  chat: AiChatClientDetail,
  refresh: ChatRefresh,
  state: TurnState,
  recover: (clearError: () => void) => Promise<void>,
) {
  const {
    activeClientMessageId, updateActiveClientMessageId, clearAttempt, baselineTime,
    setLocallyTerminalClientMessageId, setTurnControlError, setTurnRecoveryNotice, setRecoverableOutbound, restoreDraft,
  } = state;
  const t = useTranslate();
  const [activity, setActivity] = useState<ChatActivity | null>(null);
  const canonicalMessages = useMemo(() => toAiChatUiMessages(chat.messages), [chat.messages]);
  const observedCanonicalMessages = useRef(canonicalMessages);
  const transport = useMemo(() => new DefaultChatTransport<AiChatUiMessage>({
    api: `/api/ai/chats/${chat.id}/messages`,
    headers: { Accept: "text/event-stream" },
    prepareSendMessagesRequest: (options) => prepareAiChatMessageRequest(options, getBrowserTimeZone()),
  }), [chat.id]);

  const {
    clearError,
    error,
    messages,
    sendMessage,
    setMessages,
    status,
    stop,
  } = useChat<AiChatUiMessage>({
    id: chat.id,
    messages: canonicalMessages,
    transport,
    throttle: 50,
    onData: part => {
      if (part.type === "data-activity" && activeClientMessageId.current && isChatActivity(part.data)) {
        setActivity(part.data);
      }
    },
    onFinish: ({ message, finishReason, isAbort, isDisconnect, isError }) => {
      setActivity(null);
      // Revoke the draft immediately, even if fetching the saved failure is slow.
      if (finishReason !== "stop" || isAbort || isDisconnect || isError) {
        setMessages(current => current.filter(item =>
          item.role !== "assistant" || item.id !== message.id || item.metadata
        ));
      }
      if (isError && !activeClientMessageId.current) return;
      if (shouldRecoverAiChatFinishedStream({
        finishReason,
        isAbort,
        isDisconnect,
        isError,
      })) {
        void recoverPendingTurn();
        return;
      }
      clearAttempt();
      setLocallyTerminalClientMessageId(activeClientMessageId.current);
      updateActiveClientMessageId(null);
      void refresh(undefined, { quiet: true });
    },
    onError: (reason) => {
      setActivity(null);
      const denial = messageDenial(reason);
      if (!denial) return void recoverPendingTurn();
      const restored = restoreDraft(chat);
      if (restored) setRecoverableOutbound(restored.recoverable);
      clearAttempt();
      updateActiveClientMessageId(null);
      setMessages(canonicalMessages);
      setTurnRecoveryNotice("");
      setTurnControlError(denial.code === "plan_required" ? "billing.unavailable"
        : t("chat.limitReached") + " " + t("billing.resetAt", { date: localTime(denial.resetAt) }));
    },
  });

  function recoverPendingTurn() {
    return recover(clearError);
  }

  const busy = status === "submitted" || status === "streaming";
  useEffect(() => {
    const sync = observeCanonicalMessages(
      observedCanonicalMessages.current,
      canonicalMessages,
      busy,
    );
    observedCanonicalMessages.current = sync.observed;
    if (sync.apply) setMessages(canonicalMessages);
  }, [busy, canonicalMessages, setMessages]);

  useEffect(() => {
    const clientMessageId = activeClientMessageId.current;
    const terminalBaselineUpdatedAt = baselineTime(clientMessageId);
    if (!shouldSettleAiChatStreamFromCanonical({
      streamBusy: busy,
      activeClientMessageId: clientMessageId,
      canonicalMessages: chat.messages,
      terminalBaselineUpdatedAt,
    })) return;
    clearAttempt();
    setLocallyTerminalClientMessageId(clientMessageId);
    updateActiveClientMessageId(null);
    clearError();
    stop();
  }, [
    busy, chat.messages, clearError, stop, updateActiveClientMessageId, activeClientMessageId, baselineTime,
    clearAttempt, setLocallyTerminalClientMessageId,
  ]);

  return { activity: busy ? activity : null, busy, clearError, error, messages, sendMessage, status, stop };
}
