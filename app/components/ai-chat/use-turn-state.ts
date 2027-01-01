import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  preserveUnverifiedAiChatOutboundTurn,
  reconcileAiChatOutboundTurn,
  type AiChatClientDetail,
  type AiChatOutboundTurn,
} from "@/lib/ai-chat/client";
import type { ChatDraft, UpdateDraft } from "@/lib/dictation/draft";

export type SavedTurnCheck = {
  clientMessageId: string;
  terminalBaselineUpdatedAt: string | null;
  signal: AbortSignal;
};

function pendingId(messages: AiChatClientDetail["messages"]) {
  for (let i = messages.length - 1; i >= 0; i--) {
    const message = messages[i];
    if (message.role === "assistant" && message.status === "pending") return message.clientMessageId || null;
  }
  return null;
}

export function useTurnState(chat: AiChatClientDetail, draft: ChatDraft, onDraftChange: UpdateDraft) {
  const [turnControlError, setTurnControlError] = useState("");
  const [turnRecoveryNotice, setTurnRecoveryNotice] = useState("");
  const [unverifiedReply, setUnverifiedReply] = useState<(SavedTurnCheck & { checking: boolean }) | null>(null);
  const [recoverableOutbound, setRecoverableOutbound] = useState<AiChatOutboundTurn | null>(null);
  const [locallyTerminalClientMessageId, setLocallyTerminalClientMessageId] = useState<string | null>(null);
  const draftRef = useRef(draft.text);

  useEffect(() => {
    draftRef.current = draft.text;
  }, [draft.text]);

  const canonicalPendingClientMessageId = useMemo(() => pendingId(chat.messages), [chat.messages]);
  const effectiveCanonicalPendingClientMessageId = canonicalPendingClientMessageId
    === locallyTerminalClientMessageId
    ? null
    : canonicalPendingClientMessageId;

  const activeClientMessageId = useRef<string | null>(canonicalPendingClientMessageId);
  const [activeClientMessageIdState, setActiveClientMessageIdState] = useState<string | null>(
    canonicalPendingClientMessageId,
  );
  // A retry can reuse a clientMessageId. Bind background reads to the attempt.
  const attempt = useRef<AbortController | null>(null);
  useEffect(() => () => attempt.current?.abort(), [chat.id]);
  const outboundTurn = useRef<AiChatOutboundTurn | null>(null);
  const retryTerminalBaseline = useRef<{
    clientMessageId: string;
    updatedAt: string;
  } | null>(null);

  const updateDraft = useCallback((value: string, voice?: ChatDraft["voice"]) => {
    draftRef.current = value;
    onDraftChange(value, voice);
  }, [onDraftChange]);

  const updateActiveClientMessageId = useCallback((value: string | null) => {
    activeClientMessageId.current = value;
    setActiveClientMessageIdState(value);
  }, []);

  const clearRetry = useCallback(() => {
    retryTerminalBaseline.current = null;
  }, []);

  const clearAttempt = useCallback(() => {
    outboundTurn.current = null;
    clearRetry();
  }, [clearRetry]);

  function beginAttempt(clientMessageId: string, retrying: boolean, outbound?: AiChatOutboundTurn) {
    attempt.current?.abort();
    attempt.current = new AbortController();
    setUnverifiedReply(null);
    const terminal = retrying && chat.messages.find((message) => (
      message.role === "assistant"
      && message.clientMessageId === clientMessageId
      && message.status !== "pending"
    ));
    retryTerminalBaseline.current = terminal ? { clientMessageId, updatedAt: terminal.updatedAt } : null;
    outboundTurn.current = outbound ?? null;
    setLocallyTerminalClientMessageId(null);
    updateActiveClientMessageId(clientMessageId);
    setTurnControlError("");
    setTurnRecoveryNotice("");
  }

  const preserveOutbound = useCallback(() => {
    const outbound = outboundTurn.current;
    if (!outbound) return;
    const recovery = preserveUnverifiedAiChatOutboundTurn({ outbound, currentDraft: draftRef.current });
    outboundTurn.current = null;
    setRecoverableOutbound(recovery.recoverable);
    if (recovery.draft !== draftRef.current) updateDraft(recovery.draft);
  }, [updateDraft]);

  const restoreDraft = useCallback((detail: AiChatClientDetail) => {
    const outbound = outboundTurn.current;
    if (!outbound) return;
    const reconciliation = reconcileAiChatOutboundTurn({
      outbound,
      canonicalMessages: detail.messages,
      currentDraft: draftRef.current,
    });
    outboundTurn.current = null;
    if (reconciliation.draft !== draftRef.current) updateDraft(reconciliation.draft, outbound.voice);
    return reconciliation;
  }, [updateDraft]);

  const reconcileCanonicalDetail = useCallback((detail: AiChatClientDetail) => {
    const reconciliation = restoreDraft(detail);
    if (reconciliation && !reconciliation.accepted) {
      if (reconciliation.recoverable) setRecoverableOutbound(reconciliation.recoverable);
      setTurnRecoveryNotice(reconciliation.recoverable ? "" : "Your message was not sent. Its text has been restored.");
    }
    setLocallyTerminalClientMessageId(null);
    updateActiveClientMessageId(pendingId(detail.messages));
    return detail;
  }, [restoreDraft, updateActiveClientMessageId]);

  const baselineTime = useCallback((clientMessageId: string | null) => {
    const baseline = retryTerminalBaseline.current;
    return baseline && baseline.clientMessageId === clientMessageId ? baseline.updatedAt : null;
  }, []);

  useEffect(() => {
    if (effectiveCanonicalPendingClientMessageId) {
      activeClientMessageId.current = effectiveCanonicalPendingClientMessageId;
    }
  }, [
    effectiveCanonicalPendingClientMessageId,
  ]);

  return {
    activeClientMessageId, activeClientMessageIdState, updateActiveClientMessageId,
    canonicalPendingClientMessageId, effectiveCanonicalPendingClientMessageId, setLocallyTerminalClientMessageId,
    turnControlError, setTurnControlError, turnRecoveryNotice, setTurnRecoveryNotice,
    unverifiedReply, setUnverifiedReply,
    recoverableOutbound, setRecoverableOutbound, attempt, beginAttempt, clearAttempt, clearRetry, baselineTime,
    updateDraft, preserveOutbound, restoreDraft, reconcileCanonicalDetail,
  };
}

export type TurnState = ReturnType<typeof useTurnState>;
