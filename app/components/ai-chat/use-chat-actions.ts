import { useCallback, useRef, useState } from "react";
import type { ChatActionMode } from "@/app/components/ai-chat-list-actions";
import type { AiChatClientSummary } from "@/lib/ai-chat/client";
import { requestAiChatJson, requestChatDetail } from "@/lib/ai-chat/client-http";
import { clearAudio } from "@/lib/chat-audio/cache";
import type { ChatDraft } from "@/lib/dictation/draft";
import { asSummary, updateChatUrl, type useChatNavigation } from "./use-chat-navigation";

export function useChatActions({
  chat, chats, setChat, setChats, setSidebarOpen, setError, openChat, interruptOpening, openRequestId,
}: ReturnType<typeof useChatNavigation>, accountId: string) {
  const [drafts, setDrafts] = useState<Record<string, ChatDraft>>({});
  const [creating, setCreating] = useState(false);
  const [manage, setManage] = useState<{ id: string; mode: ChatActionMode } | null>(null);
  const [manageBusy, setManageBusy] = useState(false);
  const [manageError, setManageError] = useState("");
  const createInFlight = useRef(false);

  async function createChat() {
    if (createInFlight.current) return;
    createInFlight.current = true;
    setCreating(true);
    setError("");
    const requestId = interruptOpening();
    try {
      const result = await requestChatDetail("/api/ai/chats", {
        method: "POST",
        body: JSON.stringify({}),
      });
      setChats((current) => [asSummary(result.chat), ...current.filter((item) => item.id !== result.chat.id)]);
      if (requestId !== openRequestId.current) return;
      setChat(result.chat);
      setSidebarOpen(false);
      updateChatUrl(result.chat.id, "push");
    } catch (reason) {
      if (requestId === openRequestId.current) {
        setError(reason instanceof Error ? reason.message : "Could not create the chat.");
      }
    } finally {
      createInFlight.current = false;
      setCreating(false);
    }
  }

  function closeManage() {
    if (manageBusy) return;
    setManage(null);
    setManageError("");
  }

  async function renameChat(chatId: string, title: string) {
    setManageBusy(true);
    setManageError("");
    try {
      const result = await requestAiChatJson<{ chat: AiChatClientSummary }>(
        `/api/ai/chats/${encodeURIComponent(chatId)}`,
        { method: "PATCH", body: JSON.stringify({ title }) },
      );
      setChats((current) => current.map((item) => (
        item.id === chatId ? { ...item, title: result.chat.title } : item
      )));
      setChat((current) => current?.id === chatId ? { ...current, title: result.chat.title } : current);
      setManage(null);
    } catch (reason) {
      setManageError(reason instanceof Error ? reason.message : "Could not rename this chat.");
    } finally {
      setManageBusy(false);
    }
  }

  async function deleteChat(chatId: string) {
    setManageBusy(true);
    setManageError("");
    try {
      await requestAiChatJson<{ deleted: true }>(
        `/api/ai/chats/${encodeURIComponent(chatId)}`,
        { method: "DELETE" },
      );
    } catch (reason) {
      const message = reason instanceof Error ? reason.message : "";
      setManageError(message.startsWith("Another message is still being answered")
        ? "This chat is still answering. Stop the reply first, then delete it."
        : message || "Could not delete this chat.");
      setManageBusy(false);
      return;
    }
    void clearAudio(accountId, chatId).catch(() => {});
    const index = chats.findIndex((item) => item.id === chatId);
    const remaining = chats.filter((item) => item.id !== chatId);
    setChats(remaining);
    setDrafts((current) => Object.fromEntries(
      Object.entries(current).filter(([id]) => id !== chatId),
    ));
    setManage(null);
    setManageBusy(false);
    if (chat?.id !== chatId) return;
    // The open chat is gone: land on its neighbour, or on the empty state.
    const next = remaining[Math.min(Math.max(index, 0), remaining.length - 1)];
    if (next) {
      await openChat(next.id, "replace");
    } else {
      interruptOpening();
      setChat(null);
      setSidebarOpen(false);
      updateChatUrl("", "replace");
    }
  }

  const openMenu = useCallback((id: string) => {
    setManageError("");
    setManage({ id, mode: "menu" });
  }, []);

  return {
    drafts, setDrafts, creating, createChat, manage, manageBusy, manageError, setManage, setManageError,
    openMenu, closeManage, renameChat, deleteChat,
  };
}
