"use client";

import { LockedFeature } from "@/app/components/subscription-panel";
import { useTranslate } from "@/app/components/interface-language";
import { useEffect, useRef } from "react";
import { VoiceConfirmations } from "./chat-audio/preferences";
import { ChatConversation } from "@/app/components/ai-chat-conversation";
import { CloseIcon, MessageIcon, PlusIcon } from "@/app/components/ai-chat-icons";
import { ChatActionsSheet } from "@/app/components/ai-chat-list-actions";
import { Button, Chip, EmptyState, IconButton, Notice, Skeleton, Spinner } from "@/app/components/ui";
import { ChatList } from "./ai-chat/chat-list";
import { ChatCopy, useChatCopy } from "./ai-chat/native-copy";
import { useChatActions } from "./ai-chat/use-chat-actions";
import { useChatNavigation } from "./ai-chat/use-chat-navigation";

export function ChatWorkspace({ accountId, readOnly = false, subscriptionsVisible }: Readonly<{ accountId: string; readOnly?: boolean; subscriptionsVisible?: boolean }>) {
  const t = useTranslate();
  const navigation = useChatNavigation();
  const copy = useChatCopy(navigation.nativeLanguage);
  const {
    chat, chats, dictation, generationConfigured, initialLoading, openingChatId, sidebarOpen,
    setSidebarOpen, error, setError, openChat, refreshWorkspace,
  } = navigation;
  const {
    drafts, setDrafts, creating, createChat, manage, manageBusy, manageError, setManage, setManageError,
    openMenu, closeManage, renameChat, deleteChat,
  } = useChatActions(navigation, accountId);
  const sidebarRef = useRef<HTMLElement | null>(null);
  const sidebarWasOpen = useRef(false);

  // Drawer focus: land on the close control when it opens, hand focus back to the
  // "Chats" trigger when it closes (desktop keeps the list inline and never opens it).
  useEffect(() => {
    if (sidebarOpen) {
      sidebarWasOpen.current = true;
      if (window.matchMedia("(max-width: 980px)").matches) {
        sidebarRef.current?.querySelector<HTMLElement>(".ai-chat-sidebar-close")?.focus({ preventScroll: true });
      }
      return;
    }
    if (!sidebarWasOpen.current) return;
    sidebarWasOpen.current = false;
    const active = document.activeElement;
    if (!active || active === document.body || sidebarRef.current?.contains(active)) {
      document.querySelector<HTMLElement>(".ai-chat-mobile-chats")?.focus({ preventScroll: true });
    }
  }, [sidebarOpen]);

  useEffect(() => {
    if (!sidebarOpen) return;
    function closeSidebarOnEscape(event: KeyboardEvent) {
      // An open actions sheet owns Escape; the drawer waits for the next press.
      if (event.key !== "Escape" || document.querySelector(".ui-sheet")) return;
      event.preventDefault();
      setSidebarOpen(false);
    }
    document.addEventListener("keydown", closeSidebarOnEscape);
    return () => document.removeEventListener("keydown", closeSidebarOnEscape);
  }, [sidebarOpen, setSidebarOpen]);

  // Stop capture before navigation or an overlay hides its controls.
  const composerCovered = sidebarOpen || creating || Boolean(openingChatId) || Boolean(manage);
  const managedChat = manage ? chats.find((item) => item.id === manage.id) : undefined;

  return (
    <div className="ai-chat-workspace">
      <button
        aria-label={t("chat.closeList")}
        className={`ai-chat-sidebar-overlay ${sidebarOpen ? "open" : ""}`}
        onClick={() => setSidebarOpen(false)}
        tabIndex={sidebarOpen ? 0 : -1}
        type="button"
      />
      <aside className={`ai-chat-sidebar ${sidebarOpen ? "open" : ""}`} id="ai-chat-sidebar" ref={sidebarRef}>
        <div className="ai-chat-sidebar-heading">
          <div>
            <span>{t("chat.space")}</span>
            <h2>{t("chat.chats")}</h2>
          </div>
          <IconButton
            className="ai-chat-sidebar-close"
            label={t("chat.closeList")}
            onClick={() => setSidebarOpen(false)}
            variant="ghost"
          >
            <CloseIcon />
          </IconButton>
        </div>
        <Button
          block
          className="ai-chat-new"
          disabled={readOnly || initialLoading}
          icon={<PlusIcon />}
          loading={creating}
          onClick={() => void createChat()}
          variant="primary"
        >{t("chat.new")}</Button>
        <ChatList
          chats={chats}
          today={new Date().toDateString()}
          initialLoading={initialLoading}
          activeId={chat?.id}
          openingChatId={openingChatId}
          openChat={openChat}
          openMenu={openMenu}
        />
      </aside>

      <section aria-busy={Boolean(openingChatId)} className="ai-chat-main">
        {error && (
          <Notice
            action={<Button onClick={() => setError("")} variant="ghost">{t("chat.dismiss")}</Button>}
            className="ai-chat-inline-error ai-chat-workspace-error"
            tone="danger"
          >
            {t(error)}
          </Notice>
        )}
        {initialLoading && (
          <output aria-label={t("chat.loadingConversation")} className="ai-chat-conversation-loading">
            <Skeleton className="ai-chat-skeleton-bubble" />
            <Skeleton className="ai-chat-skeleton-bubble" />
            <Skeleton className="ai-chat-skeleton-bubble" />
          </output>
        )}
        {!initialLoading && !chat && readOnly && (
          <div className="ai-chat-empty-panel"><LockedFeature visible={subscriptionsVisible} message="billing.chatLocked" /></div>
        )}
        {!initialLoading && !chat && !readOnly && (
          <EmptyState
            action={(
              <Button
                icon={<PlusIcon />}
                loading={creating}
                onClick={() => void createChat()}
                size="lg"
                variant="primary"
              >{t("chat.new")}</Button>
            )}
            className="ai-chat-empty-panel"
            description={t("chat.startHint")}
            icon={<MessageIcon />}
            title={t("chat.start")}
          />
        )}
        <VoiceConfirmations key={accountId}>
          <ChatCopy.Provider value={copy}>
            {!initialLoading && chat && (
              <ChatConversation
                key={chat.id}
                accountId={accountId}
                chat={chat}
                draft={drafts[chat.id] ?? { text: "" }}
                readOnly={readOnly}
                subscriptionsVisible={subscriptionsVisible}
                dictationProvider={composerCovered ? null : dictation.provider}
                dictationLanguage={dictation.language}
                generationConfigured={generationConfigured && !readOnly}
                onDraftChange={(text, voice) => setDrafts(current => ({
                  ...current, [chat.id]: { text, voice },
                }))}
                onOpenSidebar={() => setSidebarOpen(true)}
                refresh={(signal, options) => refreshWorkspace(chat.id, signal, options)}
                sidebarOpen={sidebarOpen}
              />
            )}
          </ChatCopy.Provider>
        </VoiceConfirmations>
        {openingChatId && chat && openingChatId !== chat.id && (
          <Chip className="ai-chat-opening" role="status"><Spinner /> {t("chat.opening")}</Chip>
        )}
      </section>

      {managedChat && manage && (
        <ChatActionsSheet
          busy={manageBusy}
          chat={managedChat}
          error={manageError}
          key={managedChat.id}
          mode={manage.mode}
          onClose={closeManage}
          onDelete={() => void deleteChat(managedChat.id)}
          onModeChange={(mode) => {
            setManageError("");
            setManage({ id: managedChat.id, mode });
          }}
          onRename={(title) => void renameChat(managedChat.id, title)}
        />
      )}
    </div>
  );
}
