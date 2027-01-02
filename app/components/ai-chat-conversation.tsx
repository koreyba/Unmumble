"use client";

import { clientLanguage, languages } from "@/lib/learning-language";
import { LockedFeature } from "@/app/components/subscription-panel";
import { useTranslate } from "@/app/components/interface-language";
import { type ReactNode, useCallback, useMemo, useRef, useState } from "react";
import { ArrowDownIcon, MenuIcon, RetryIcon, SparkleIcon } from "@/app/components/ai-chat-icons";
import { ChatSelectionActions } from "@/app/components/ai-chat-selection-actions";
import { AiChatComposer } from "@/app/components/ai-chat-composer";
import { useSpeechModel } from "./chat-audio/model";
import { ChatAudioCard } from "./chat-audio/card";
import { splitAudio } from "@/lib/chat-audio/contract";
import { ChatExercise } from "./chat-exercise";
import { isExerciseAnswer, readExercise } from "@/lib/ai-chat/exercise/protocol";
import { AI_CHAT_LIMITS } from "@/lib/ai-chat/contracts";
import { savedExercises } from "@/lib/ai-chat/exercise/history";
import { ReportReply } from "@/app/components/report-reply";
import { InteractiveEnglishText } from "@/app/components/interactive-english-text";
import { Badge, Button, EmptyState, IconButton, Notice } from "@/app/components/ui";
import { useAiChatTurnController, type AiChatRefreshOptions } from "@/app/components/use-ai-chat-turn-controller";
import { aiChatUiMessageText, type AiChatClientDetail, type AiChatUiMessage, type AiChatUiMetadata } from "@/lib/ai-chat/client";
import { aiChatApiError } from "@/lib/ai-chat/client-http";
import type { ChatDraft, UpdateDraft } from "@/lib/dictation/draft";
import { useChatSelection } from "./ai-chat/use-chat-selection";
import { createActivityRotation } from "@/lib/ai-chat/activity/rotation";
import { ActivityIndicator } from "./ai-chat/activity";
import { useChatScroll } from "./ai-chat/use-chat-scroll";

// The placeholder and the streamed reply share the same user message.
function rowKey(message: AiChatUiMessage, previous?: AiChatUiMessage) {
  if (message.role === "assistant" && previous?.role === "user") return "reply:" + previous.id;
  return message.role + ":" + message.id;
}

function generationStatusLabel(cancelling: boolean, status: string, waiting: boolean) {
  if (cancelling) return "chat.stopping";
  if (status === "submitted") return "chat.preparing";
  if (status === "streaming") return "chat.responding";
  return waiting ? "chat.waiting" : "chat.ready";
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
  accountId,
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
  accountId: string;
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
  const speech = useSpeechModel();
  const [following, setFollowing] = useState<"reply" | "bottom" | null>("reply");
  const messageList = useRef<HTMLDivElement>(null);
  const followLatest = useCallback(() => setFollowing("reply"), []);
  const { selection, setSelection, chooseText, dismissSelection } = useChatSelection(messageList);
  const {
    activity,
    activeTurnId,
    cancelling,
    freshReplyId,
    messages,
    recoverableOutbound,
    retry,
    retryRecoverableOutbound,
    savedReplyCheck,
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

  const [rotation] = useState(() => createActivityRotation());
  const keepLastCaption = status === "ready" && !turnBusy && !savedReplyCheck;

  // Keep the same reply row while the stream assigns its message ID. The
  // placeholder is local to rendering and never enters history or transport.
  const rows: AiChatUiMessage[] = (status === "submitted" || status === "streaming") && messages.at(-1)?.role === "user"
    ? [...messages, { id: "pending", role: "assistant", parts: [] }]
    : messages;

  // Messages that were already in the chat when it opened do not animate in.
  const [openingMessageIds] = useState(() => new Set(messages.map((message) => message.id)));
  // Only saved assistant messages can start a worker. Keep one session per conversation.
  const { exercises, latest, latestActivity } = useMemo(() => savedExercises(chat.messages), [chat.messages]);
  const attachments = useMemo(() => new Map(Array.from(exercises, ([id, entry]) =>
    [id, entry.source ? splitAudio(entry.source) : null])), [exercises]);
  const recent = chat.messages.slice(-AI_CHAT_LIMITS.historyMessages).some(row => row.id === latest);
  const [chosen, setChosen] = useState<{ latest: string; id: string } | null>(null);
  const active = chosen?.latest === latestActivity ? chosen.id : latestActivity;

  const { handleMessageScroll, jumpToBottom } = useChatScroll({
    messages, status, selection, setSelection, messageList, following, setFollowing,
  });

  return (
    <section className="ai-chat-conversation" data-turn-busy={turnBusy || undefined}
      aria-label={t("chat.conversation", { title: chat.title })}>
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
        {!(activity && activeTurnId) && (
          <Badge
            aria-live="polite"
            className={`ai-chat-generation-status ${turnBusy ? "busy" : ""}`}
            role="status"
            tone={turnBusy ? "warning" : "success"}
          >
            {t(generationStatusLabel(cancelling, status, waitingForResponse))}
          </Badge>
        )}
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
              description={t("chat.suggestions") + (languages[clientLanguage()].chatAudio && speech?.supported ? " " + t("speech.askTutor") : "")}
              icon={<SparkleIcon />}
              title={t("chat.lead")}
            />
          ) : rows.map((message, index) => {
            const previous = rows[index - 1];
            const content = aiChatUiMessageText(message);
            const exercise = message.role === "assistant" ? exercises.get(message.id) : null;
            const attachment = attachments.get(message.id);
            const incoming = message.role === "assistant" && !message.metadata && readExercise(content);
            const text = exercise?.intro ?? (incoming ? incoming.intro : content);
            const failed = message.metadata?.status === "failed";
            // The SDK can publish "submitted" before the throttled list includes this turn.
            const showActivity = message.role === "assistant" && message === rows.at(-1) && !failed
              && previous?.role === "user" && (activity ? previous.id === activeTurnId : keepLastCaption);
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
            } else if (!failed && !exercise && !savedReplyCheck && !showActivity && message === rows.at(-1)) {
              body = <ThinkingIndicator />;
            }
            return (
              <article
                className={`ai-chat-message ${message.role}${openingMessageIds.has(message.id) ? "" : " ai-chat-message-enter"}`}
                key={rowKey(message, previous)}
              >
                <span className="ai-chat-message-role">{message.role === "user" ? t("chat.you") : "Unmumble AI"}</span>
                {message.role === "user" && isExerciseAnswer(message.id) && <strong>{t("exercise.response")}</strong>}
                {body}
                {showActivity && <ActivityIndicator key={previous.id} activity={activity} rotation={rotation} />}
                {languages[clientLanguage()].chatAudio && attachment?.audio && (
                  <ChatAudioCard
                    audio={attachment.audio}
                    autoGenerate={message.id === freshReplyId && !exercise?.inheritedAudio}
                    accountId={accountId}
                    chatId={chat.id}
                    messageId={message.id}
                  />
                )}
                {attachment?.exercise && (
                  <ChatExercise
                    active={active === message.id}
                    open={() => setChosen({ latest: latestActivity, id: message.id })}
                    source={attachment.exercise}
                    busy={turnBusy || !generationConfigured || Boolean(readOnly)}
                    onSubmit={answer => void sendDraft({ messageId: message.id, answer })}
                  />
                )}
                {exercise && !exercise.source && <p role="alert">{t("exercise.formatError")}</p>}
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
        </div>
        {!following && (
          <IconButton className="ai-chat-jump-latest" label={t("chat.jump")} onClick={jumpToBottom} pill>
            <ArrowDownIcon />
          </IconButton>
        )}
      </div>

      {selection && (
        <ChatSelectionActions
          key={`${selection.messageId}:${selection.text}:${selection.context}`}
          onDismiss={dismissSelection}
          selection={selection}
        />
      )}

      {savedReplyCheck && <Notice tone="warning" action={
        <Button size="sm" loading={savedReplyCheck.checking} onClick={savedReplyCheck.retry}>{t("chat.retry")}</Button>
      }>{t("chat.savedCheck")}</Notice>}
      {readOnly ? <Notice action={turnBusy && (
        <Button size="sm" disabled={cancelling} onClick={stopPendingTurn}>
          {t(cancelling ? "chat.stoppingResponse" : "chat.stop")}
        </Button>
      )}>
        <LockedFeature visible={subscriptionsVisible} message="billing.chatLocked" />
        {turnControlError && <span>{t(turnControlError)}</span>}
      </Notice> : <AiChatComposer
        cancelling={cancelling}
        chatId={chat.id}
        hasExercise={recent}
        dictationProvider={dictationProvider}
        dictationLanguage={dictationLanguage}
        draft={draft}
        generationConfigured={generationConfigured}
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
