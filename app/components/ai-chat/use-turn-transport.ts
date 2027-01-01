import { useChat } from "@ai-sdk/react";
import { DefaultChatTransport, type ChatTransport, type UIMessageChunk } from "ai";
import { useEffect, useEffectEvent, useMemo, useRef, useState } from "react";
import {
  AI_CHAT_CANONICAL_RECOVERY_WINDOW_MS,
  prepareAiChatMessageRequest,
  recoverAiChatCanonicalTurn,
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
import { audioAvailable } from "@/lib/chat-audio/model";
import { getBrowserTimeZone } from "@/app/components/workspace/practice-memory-client";
import type { ChatRefresh } from "./use-turn-recovery";
import type { SavedTurnCheck, TurnState } from "./use-turn-state";

const STREAM_IDLE_MS = 15_000;

// Our server commits before the final SDK event. Don't wait for an HTTP EOF
// that may never reach the client. A text-end or finish-step is not final.
function closeAtFinish(transport: ChatTransport<AiChatUiMessage>): ChatTransport<AiChatUiMessage> {
  return {
    reconnectToStream: options => transport.reconnectToStream(options),
    async sendMessages(options) {
      const stream = await transport.sendMessages(options);
      return stream.pipeThrough(new TransformStream<UIMessageChunk, UIMessageChunk>({
        transform(chunk, controller) {
          controller.enqueue(chunk);
          if (chunk.type === "finish") controller.terminate();
        },
      }));
    },
  };
}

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
    activeClientMessageId, updateActiveClientMessageId, attempt, preserveOutbound, clearAttempt, baselineTime,
    setLocallyTerminalClientMessageId, setTurnControlError, setTurnRecoveryNotice, setRecoverableOutbound, restoreDraft,
    unverifiedReply, setUnverifiedReply,
  } = state;
  const t = useTranslate();
  const [activity, setActivity] = useState<ChatActivity | null>(null);
  const canonicalMessages = useMemo(() => toAiChatUiMessages(chat.messages), [chat.messages]);
  const observedCanonicalMessages = useRef(canonicalMessages);
  const transport = useMemo(() => closeAtFinish(new DefaultChatTransport<AiChatUiMessage>({
    api: `/api/ai/chats/${chat.id}/messages`,
    headers: { Accept: "text/event-stream" },
    prepareSendMessagesRequest: options => prepareAiChatMessageRequest(options, getBrowserTimeZone(), audioAvailable()),
  })), [chat.id]);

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
      const signal = attempt.current?.signal;
      if (!signal || signal.aborted) return;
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
      const clientMessageId = activeClientMessageId.current;
      if (!clientMessageId) return;
      void checkSavedTurn({ clientMessageId, signal, terminalBaselineUpdatedAt: baselineTime(clientMessageId) }, "finished");
      clearAttempt();
      setLocallyTerminalClientMessageId(clientMessageId);
      updateActiveClientMessageId(null);
    },
    onError: (reason) => {
      if (attempt.current?.signal.aborted) return;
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

  const settleReader = useEffectEvent((clientMessageId: string | null) => {
    // The busy observer already consumed this snapshot, so apply it before
    // stopping the local reader. Only an explicit user Stop cancels a turn.
    setMessages(canonicalMessages);
    clearAttempt();
    setLocallyTerminalClientMessageId(clientMessageId);
    updateActiveClientMessageId(null);
    clearError();
    stop();
  });

  const busy = status === "submitted" || status === "streaming";
  async function checkSavedTurn(turn: SavedTurnCheck, mode: "idle" | "finished" | "retry") {
    const { clientMessageId, terminalBaselineUpdatedAt, signal } = turn;
    if (signal.aborted) return;
    const idle = mode === "idle";
    // After finish, keep the normal workspace refresh. If it stalls (even
    // just the sidebar), fall back once to the detail alone. Idle streams
    // only read the detail and never apply pending or stale snapshots.
    let detailOnly = mode !== "finished";
    const result = await recoverAiChatCanonicalTurn({
      clientMessageId, terminalBaselineUpdatedAt, signal,
      delaysMs: detailOnly ? [0] : [0, 0],
      recoveryWindowMs: idle ? AI_CHAT_CANONICAL_RECOVERY_WINDOW_MS - STREAM_IDLE_MS : 0,
      pollIntervalMs: STREAM_IDLE_MS,
      maxPollIntervalMs: 30_000,
      refresh: probeSignal => {
        const response = refresh(probeSignal, {
          quiet: true, detailOnly,
          acceptDetail: detail => detail.id === chat.id && shouldSettleAiChatStreamFromCanonical({
            streamBusy: true, activeClientMessageId: clientMessageId,
            canonicalMessages: detail.messages, terminalBaselineUpdatedAt,
          }),
        });
        detailOnly = true;
        return response;
      },
    }).catch(() => null); // Superseded by another chunk, turn or navigation.
    // A finish event confirms delivery. Only the saved detail may be retried,
    // even if the SDK has no visible text outside the attachment.
    if (!idle && !signal.aborted) {
      setUnverifiedReply(result?.state === "terminal" ? null : { ...turn, checking: false });
    }
    return result;
  }

  function retrySavedReply() {
    if (!unverifiedReply || unverifiedReply.checking || unverifiedReply.signal.aborted) return;
    setUnverifiedReply({ ...unverifiedReply, checking: true });
    void checkSavedTurn(unverifiedReply, "retry");
  }

  const probe = useEffectEvent(async (clientMessageId: string, signal: AbortSignal) => {
    const result = await checkSavedTurn({ clientMessageId, signal, terminalBaselineUpdatedAt: baselineTime(clientMessageId) }, "idle");
    if (signal.aborted || result?.state === "terminal" || activeClientMessageId.current !== clientMessageId) return;
    // The full recovery window elapsed. Preserve a safe Retry and the draft
    // before stopping the local reader, without starting a second recovery.
    preserveOutbound();
    setTurnRecoveryNotice("We couldn't verify the saved response. Your message is available to retry safely when the connection is back.");
    settleReader(clientMessageId);
  });

  // Progress postpones the first probe and aborts any obsolete read. Merely
  // editing the composer does not change the SDK's messages snapshot.
  useEffect(() => {
    if (!busy) return;
    const clientMessageId = activeClientMessageId.current;
    if (!clientMessageId) return;
    let controller: AbortController | undefined;
    const timer = setTimeout(() => {
      controller = new AbortController();
      void probe(clientMessageId, controller.signal);
    }, STREAM_IDLE_MS);
    return () => {
      clearTimeout(timer);
      controller?.abort();
    };
  }, [busy, chat.id, activeClientMessageId, messages]);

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
    settleReader(clientMessageId);
  }, [busy, chat.messages, activeClientMessageId, baselineTime]);

  return { activity: busy ? activity : null, busy, clearError, error, messages, retrySavedReply, sendMessage, status, stop };
}
