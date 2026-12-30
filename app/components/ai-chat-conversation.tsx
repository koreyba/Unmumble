"use client";

import { LockedFeature } from "@/app/components/subscription-panel";

import { useTranslate } from "@/app/components/interface-language";
import {
  type ReactNode,
  type UIEvent as ReactUIEvent,
  useCallback,
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { ArrowDownIcon, MenuIcon, RetryIcon, SparkleIcon } from "@/app/components/ai-chat-icons";
import { ChatSelectionActions } from "@/app/components/ai-chat-selection-actions";
import { AiChatComposer } from "@/app/components/ai-chat-composer";
import { ChatExercise } from "./chat-exercise";
import { isExerciseAnswer, readExercise } from "@/lib/ai-chat/exercise/protocol";
import { savedExercises } from "@/lib/ai-chat/exercise/history";
import { ReportReply } from "@/app/components/report-reply";
import { InteractiveEnglishText } from "@/app/components/interactive-english-text";
import { Badge, Button, EmptyState, IconButton, Notice } from "@/app/components/ui";
import {
  useAiChatTurnController,
  type AiChatRefreshOptions,
} from "@/app/components/use-ai-chat-turn-controller";
import {
  aiChatUiMessageText,
  type AiChatClientDetail,
  type AiChatUiMetadata,
} from "@/lib/ai-chat/client";
import { aiChatApiError } from "@/lib/ai-chat/client-http";
import { isSameChatSelection, type ChatTextSelection } from "@/lib/ai-chat/selection";
import type { ChatDraft, UpdateDraft } from "@/lib/dictation/draft";

function dockedSelection() {
  return window.matchMedia("(max-width: 760px), (pointer: coarse)").matches;
}

// The toolbar takes space from the transcript when it opens or shows a translation.
// Only move the log enough to keep the selected line and its native handles visible.
function revealSelection(log: HTMLElement) {
  const selection = window.getSelection();
  const range = selection?.rangeCount && !selection.isCollapsed && log.contains(selection.anchorNode)
    ? selection.getRangeAt(0)
    : log.querySelector('[data-interactive-english-word][aria-expanded="true"]');
  if (!range) return;
  const rect = range.getBoundingClientRect();
  const bounds = log.getBoundingClientRect();
  const overflow = rect.bottom + 28 - bounds.bottom;
  if (overflow > 0 && rect.top >= bounds.top) log.scrollTop += overflow;
}

function generationStatusLabel(cancelling: boolean, status: string, waiting: boolean) {
  if (cancelling) return "Stopping…";
  if (status === "submitted") return "Thinking…";
  if (status === "streaming") return "Responding…";
  return waiting ? "Waiting…" : "Ready";
}

function ThinkingIndicator() {
  const t = useTranslate();
  return (
    <span className="ai-chat-thinking">
      <span aria-hidden="true" className="ai-chat-typing"><i /><i /><i /></span>
      <span className="ai-chat-visually-hidden">{t("chat.preparing")}</span>
    </span>
  );
}

function generationFailureMessage(metadata: AiChatUiMetadata | undefined) {
  return aiChatApiError(
    { error: { code: metadata?.errorCode || undefined } },
    "The response failed.",
    metadata?.terminal || null,
  );
}

export function ChatConversation({
  readOnly,
  subscriptionsVisible,
  chat,
  dictationProvider,
  dictationLanguage,
  draft,
  generationConfigured,
  onDraftChange,
  onOpenSidebar,
  refresh,
  sidebarOpen,
}: Readonly<{
  readOnly?: boolean;
  subscriptionsVisible?: boolean;
  chat: AiChatClientDetail;
  dictationProvider: string | null;
  dictationLanguage?: string;
  draft: ChatDraft;
  generationConfigured: boolean;
  onDraftChange: UpdateDraft;
  onOpenSidebar: () => void;
  refresh: (signal?: AbortSignal, options?: AiChatRefreshOptions) => Promise<AiChatClientDetail | null>;
  sidebarOpen: boolean;
}>) {
  const t = useTranslate();
  const [selection, setSelection] = useState<ChatTextSelection | null>(null);
  const [following, setFollowing] = useState<"reply" | "bottom" | null>("reply");
  const messageList = useRef<HTMLDivElement>(null);
  const followLatest = useCallback(() => setFollowing("reply"), []);
  const {
    cancelling,
    messages,
    recoverableOutbound,
    retry,
    retryRecoverableOutbound,
    sendDraft,
    status,
    stopPendingTurn,
    turnBusy,
    turnControlError,
    turnRecoveryNotice,
    updateDraft,
    waitingForResponse,
  } = useAiChatTurnController({
    chat,
    draft,
    generationConfigured,
    onDraftChange,
    onFollowLatest: followLatest,
    refresh,
  });

  // Messages that were already in the chat when it opened do not animate in.
  const [openingMessageIds] = useState(() => new Set(messages.map((message) => message.id)));
  // Only saved assistant messages can start a worker. Keep one session per conversation.
  const { exercises, latest: latestExercise } = useMemo(() => savedExercises(chat.messages), [chat.messages]);
  const [chosen, setChosen] = useState<{ latest: string; id: string } | null>(null);
  const active = chosen?.latest === latestExercise ? chosen.id : latestExercise;

  // Scrolling the page as well as the log can push the composer behind the keyboard.
  function scrollToLatest(behavior: ScrollBehavior) {
    const log = messageList.current;
    if (log) log.scrollTo({ top: log.scrollHeight, behavior });
  }

  // Scrolling into the follow zone must not move an exercise out from under a pointer.
  const followIncoming = useEffectEvent(() => {
    // A docked toolbar needs to keep the selection in view, even near the bottom.
    if (selection && dockedSelection()) return;
    const log = messageList.current;
    if (!following || !log) return;
    const latest = log.lastElementChild;
    if (following === "reply" && latest instanceof HTMLElement && latest.classList.contains("assistant")) {
      // The browser clamps short answers to the bottom. Stop at the first line
      // of a long reply, even if it arrives in one update or the keyboard opens.
      log.scrollTop = latest.offsetTop - parseFloat(getComputedStyle(log).paddingTop);
      if (log.scrollHeight - log.clientHeight - log.scrollTop > 1) setFollowing(null);
    } else {
      scrollToLatest("auto");
    }
  });
  useLayoutEffect(() => { followIncoming(); }, [messages, status]);

  // A growing draft or the on-screen keyboard can shrink the log without a new message.
  useEffect(() => {
    const log = messageList.current;
    if (!log) return;
    const observer = new ResizeObserver(() => followIncoming());
    observer.observe(log);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    const dismiss = () => { if (!dockedSelection()) setSelection(null); };
    window.addEventListener("resize", dismiss);
    return () => window.removeEventListener("resize", dismiss);
  }, []);

  useEffect(() => {
    const log = messageList.current;
    if (!log || !selection || !dockedSelection()) return;
    const observer = new ResizeObserver(() => revealSelection(log));
    observer.observe(log);
    return () => observer.disconnect();
  }, [selection]);

  function handleMessageScroll(event: ReactUIEvent<HTMLDivElement>) {
    const element = event.currentTarget;
    const atBottom = element.scrollHeight - element.scrollTop - element.clientHeight <= 1;
    setFollowing(current => atBottom ? current ?? "bottom" : null);
    if (selection && !dockedSelection()) setSelection(null);
  }

  function chooseText(
    messageId: string,
    text: string,
    context: string,
    anchor: ChatTextSelection["anchor"],
    wordStart?: number,
  ) {
    const next = { messageId, text, context, anchor, wordStart };
    setSelection((current) => {
      if (!current || !isSameChatSelection(current, next)) return next;
      const samePosition = current.wordStart === wordStart
        && current.anchor.left === anchor.left && current.anchor.top === anchor.top;
      return samePosition ? current : next;
    });
  }

  function dismissSelection() {
    const range = window.getSelection();
    const message = range?.anchorNode?.parentElement?.closest<HTMLElement>("[data-chat-message-id]");
    if (message && message.dataset.chatMessageId === selection?.messageId) range?.removeAllRanges();
    setSelection(null);
  }

  const jumpToLatest = !following && (
    <IconButton
      className="ai-chat-jump-latest"
      label={t("chat.jump")}
      onClick={() => {
        setFollowing("bottom");
        const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
        scrollToLatest(reduceMotion ? "auto" : "smooth");
      }}
      pill
    >
      <ArrowDownIcon />
    </IconButton>
  );

  return (
    <section className="ai-chat-conversation" aria-label={t("chat.conversation", { title: chat.title })}>
      <header className="ai-chat-conversation-header">
        <Button
          aria-controls="ai-chat-sidebar"
          aria-expanded={sidebarOpen}
          className="ai-chat-mobile-chats"
          icon={<MenuIcon />}
          onClick={onOpenSidebar}
        >
          {t("chat.chats")}
        </Button>
        <div className="ai-chat-conversation-title">
          <span className="ai-chat-conversation-label">{t("chat.vocabulary")}</span>
          <h2>{chat.title}</h2>
        </div>
        <Badge
          aria-live="polite"
          className={`ai-chat-generation-status ${turnBusy ? "busy" : ""}`}
          role="status"
          tone={turnBusy ? "warning" : "success"}
        >
          {t(generationStatusLabel(cancelling, status, waitingForResponse))}
        </Badge>
      </header>

      <div className="ai-chat-log">
        <div
          aria-live="polite"
          aria-relevant="additions text"
          className="ai-chat-messages"
          ref={messageList}
          onScroll={handleMessageScroll}
          role="log"
        >
          {messages.length === 0 ? (
            <EmptyState
              className="ai-chat-empty"
              description={t("chat.suggestions")}
              icon={<SparkleIcon />}
              title={t("chat.lead")}
            />
          ) : messages.map((message) => {
            const content = aiChatUiMessageText(message);
            const exercise = message.role === "assistant" ? exercises.get(message.id) : null;
            const incoming = message.role === "assistant" && !message.metadata && readExercise(content);
            const text = exercise?.intro ?? (incoming ? incoming.intro : content);
            const failed = message.metadata?.status === "failed";
            let body: ReactNode = null;
            if (text) {
              body = (
                <div className="ai-chat-message-text" data-chat-message-id={message.id}>
                  <InteractiveEnglishText
                    activeWordStart={selection?.messageId === message.id ? selection.wordStart : undefined}
                    markdown={message.role === "assistant"}
                    maxSelectionCharacters={500}
                    onPhraseClear={() => setSelection(current =>
                      current?.messageId === message.id && current.wordStart === undefined ? null : current
                    )}
                    onPhraseSelect={(phrase, context, details) => chooseText(
                      message.id,
                      phrase,
                      context,
                      details.anchor,
                    )}
                    onWordActivate={(word, context, details) => chooseText(
                      message.id,
                      word,
                      context,
                      details.anchor,
                      details.start,
                    )}
                    text={text}
                  />
                </div>
              );
            } else if (!failed && !exercise) {
              body = <ThinkingIndicator />;
            }
            return (
              <article
                className={`ai-chat-message ${message.role}${openingMessageIds.has(message.id) ? "" : " ai-chat-message-enter"}`}
                key={message.id}
              >
                <span className="ai-chat-message-role">{message.role === "user" ? t("chat.you") : "Unmumble AI"}</span>
                {message.role === "user" && isExerciseAnswer(message.id) && <strong>{t("exercise.response")}</strong>}
                {body}
                {exercise?.source && (
                  <ChatExercise
                    active={active === message.id}
                    open={() => setChosen({ latest: latestExercise, id: message.id })}
                    source={exercise.source}
                    busy={turnBusy || !generationConfigured || Boolean(readOnly)}
                    onSubmit={answer => void sendDraft({ messageId: message.id, answer })}
                  />
                )}
                {exercise && !exercise.source && <p role="alert">{t("exercise.error")}</p>}
                {message.role === "assistant" && content && (!turnBusy || message !== messages.at(-1)) && (
                  <ReportReply chatId={chat.id} messageId={message.id} />
                )}
                {failed && (
                  <Notice
                    action={!readOnly && (
                      <Button
                        disabled={turnBusy || !generationConfigured}
                        icon={<RetryIcon />}
                        onClick={() => void retry(message.metadata!.clientMessageId)}
                      >{t("chat.retry")}</Button>
                    )}
                    className="ai-chat-message-failure"
                    tone="danger"
                  >
                    {t(readOnly ? "chat.failed" : generationFailureMessage(message.metadata))}
                  </Notice>
                )}
              </article>
            );
          })}
          {status === "submitted" && messages[messages.length - 1]?.role === "user" && (
            <article className="ai-chat-message assistant ai-chat-message-enter">
              <span className="ai-chat-message-role">Unmumble AI</span>
              <ThinkingIndicator />
            </article>
          )}
        </div>
      </div>

      {selection && (
        <ChatSelectionActions
          key={`${selection.messageId}:${selection.text}:${selection.context}`}
          onDismiss={dismissSelection}
          selection={selection}
        />
      )}

      {readOnly ? <Notice action={turnBusy ? (
        <>
          {jumpToLatest}
          <Button size="sm" disabled={cancelling} onClick={stopPendingTurn}>
            {t(cancelling ? "chat.stoppingResponse" : "chat.stop")}
          </Button>
        </>
      ) : jumpToLatest}>
        <LockedFeature visible={subscriptionsVisible} message="billing.chatLocked" />
        {turnControlError && <span>{t(turnControlError)}</span>}
      </Notice> : <AiChatComposer
        cancelling={cancelling}
        chatId={chat.id}
        dictationProvider={dictationProvider}
        dictationLanguage={dictationLanguage}
        draft={draft}
        generationConfigured={generationConfigured}
        jumpToLatest={jumpToLatest}
        onDraftChange={updateDraft}
        onExpand={() => setSelection(null)}
        onRetryRecoverable={() => void retryRecoverableOutbound()}
        onSend={sendDraft}
        onStop={stopPendingTurn}
        showRecoverableOutbound={Boolean(recoverableOutbound)}
        turnBusy={turnBusy}
        turnControlError={turnControlError}
        turnRecoveryNotice={turnRecoveryNotice}
      />}
    </section>
  );
}
