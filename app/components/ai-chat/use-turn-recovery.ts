import { useCallback, useEffect, useRef, useState } from "react";
import {
  AI_CHAT_CANONICAL_RECOVERY_WINDOW_MS,
  recoverAiChatCanonicalTurn,
  withAiChatCancelDeadline,
  type AiChatClientDetail,
} from "@/lib/ai-chat/client";
import { requestAiChatJson } from "@/lib/ai-chat/client-http";
import type { TurnState } from "./use-turn-state";

export type AiChatRefreshOptions = {
  quiet?: boolean;
  detailOnly?: boolean;
  acceptDetail?: (detail: AiChatClientDetail) => boolean;
};

export type ChatRefresh = (
  signal?: AbortSignal,
  options?: AiChatRefreshOptions,
) => Promise<AiChatClientDetail | null>;

export function useTurnRecovery(chat: AiChatClientDetail, refresh: ChatRefresh, state: TurnState) {
  const {
    activeClientMessageId, updateActiveClientMessageId, canonicalPendingClientMessageId,
    setTurnControlError, setTurnRecoveryNotice, setLocallyTerminalClientMessageId,
    clearAttempt, clearRetry, baselineTime, preserveOutbound, reconcileCanonicalDetail,
  } = state;
  const [cancelling, setCancelling] = useState(false);
  const activeCancellation = useRef<Promise<void> | null>(null);
  const activeRecovery = useRef<Promise<void> | null>(null);
  const activeRecoveryController = useRef<AbortController | null>(null);

  useEffect(() => () => {
    activeRecoveryController.current?.abort();
  }, [chat.id]);

  const reconcileAfterRefresh = useCallback(async (
    signal?: AbortSignal,
    options?: AiChatRefreshOptions,
  ) => {
    const detail = await refresh(signal, options);
    return detail ? reconcileCanonicalDetail(detail) : null;
  }, [reconcileCanonicalDetail, refresh]);

  const cancelPendingTurn = useCallback(() => {
    if (activeCancellation.current) return activeCancellation.current;
    const clientMessageId = activeClientMessageId.current;
    if (!clientMessageId) return Promise.resolve();

    setTurnControlError("");
    setCancelling(true);
    const cancellation = withAiChatCancelDeadline(async (signal) => {
      try {
        await requestAiChatJson(
          `/api/ai/chats/${encodeURIComponent(chat.id)}/messages/${encodeURIComponent(clientMessageId)}/cancel`,
          { method: "POST", body: JSON.stringify({}), signal },
        );
        signal.throwIfAborted();
        activeRecoveryController.current?.abort();
        setTurnRecoveryNotice("");
        clearAttempt();
        setLocallyTerminalClientMessageId(clientMessageId);
        if (activeClientMessageId.current === clientMessageId) {
          updateActiveClientMessageId(null);
        }
        void refresh(undefined, { quiet: true });
      } catch (cancelError) {
        signal.throwIfAborted();
        const detail = await reconcileAfterRefresh(signal, { quiet: true });
        signal.throwIfAborted();
        if (!detail) throw cancelError;
        const stillPending = detail.messages.some((message) => (
          message.role === "assistant"
          && message.status === "pending"
          && message.clientMessageId === clientMessageId
        ));
        if (stillPending) {
          setTurnControlError(cancelError instanceof Error
            ? cancelError.message
            : "The active response could not be stopped. Try again.");
        }
      }
    }).catch(() => {
      preserveOutbound();
      if (canonicalPendingClientMessageId !== clientMessageId) {
        updateActiveClientMessageId(null);
      }
      setTurnControlError(
        "We couldn't verify delivery. You can safely retry the same message when the connection is back.",
      );
    }).finally(() => {
      activeCancellation.current = null;
      setCancelling(false);
    });
    activeCancellation.current = cancellation;
    return cancellation;
  }, [
    canonicalPendingClientMessageId,
    chat.id,
    reconcileAfterRefresh,
    refresh,
    updateActiveClientMessageId,
    preserveOutbound, setTurnControlError, setTurnRecoveryNotice, setLocallyTerminalClientMessageId,
    activeClientMessageId, clearAttempt,
  ]);

  function recover(clearError: () => void) {
    if (activeRecovery.current) return activeRecovery.current;
    const clientMessageId = activeClientMessageId.current;
    clearError();
    if (!clientMessageId) return Promise.resolve();

    setTurnControlError("");
    setTurnRecoveryNotice("The live connection was interrupted. Checking the saved response…");
    const recoveryController = new AbortController();
    activeRecoveryController.current = recoveryController;
    const terminalBaselineUpdatedAt = baselineTime(clientMessageId);
    const recovery = recoverAiChatCanonicalTurn({
      clientMessageId,
      terminalBaselineUpdatedAt,
      recoveryWindowMs: AI_CHAT_CANONICAL_RECOVERY_WINDOW_MS,
      refresh: (signal) => refresh(signal, { quiet: true, detailOnly: true }),
      signal: recoveryController.signal,
    }).then((result) => {
      if (recoveryController.signal.aborted) return;
      clearError();
      if (result.detail) reconcileCanonicalDetail(result.detail);
      if (result.state === "terminal") {
        clearRetry();
        setTurnRecoveryNotice("");
      } else if (result.state === "pending") {
        clearRetry();
        setTurnRecoveryNotice(
          "We couldn't confirm a final response before recovery timed out. You can stop this turn or reopen the chat after the connection returns.",
        );
      } else {
        preserveOutbound();
        setLocallyTerminalClientMessageId(clientMessageId);
        updateActiveClientMessageId(null);
        setTurnRecoveryNotice(
          "We couldn't verify the saved response. Your message is available to retry safely when the connection is back.",
        );
      }
    }).catch((recoveryError) => {
      if (recoveryController.signal.aborted) return;
      setTurnControlError(recoveryError instanceof Error
        ? recoveryError.message
        : "The saved response could not be checked. Try again when the connection is back.");
    }).finally(() => {
      if (activeRecoveryController.current === recoveryController) {
        activeRecovery.current = null;
        activeRecoveryController.current = null;
      }
    });
    activeRecovery.current = recovery;
    return recovery;
  }

  return { cancelling, cancelPendingTurn, recover };
}
