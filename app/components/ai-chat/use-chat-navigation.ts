import { clientLanguage } from "@/lib/learning-language";
import { useCallback, useEffect, useRef, useState } from "react";
import type { AiChatRefreshOptions } from "@/app/components/use-ai-chat-turn-controller";
import type { AiChatClientDetail, AiChatClientSummary } from "@/lib/ai-chat/client";
import { loadChatList, requestChatDetail } from "@/lib/ai-chat/client-http";

type HistoryMode = "none" | "push" | "replace";

export function asSummary(chat: AiChatClientDetail): AiChatClientSummary {
  return {
    id: chat.id,
    title: chat.title,
    explanationLanguage: chat.explanationLanguage,
    targetCount: chat.targetCount,
    messageCount: chat.messageCount,
    preview: chat.preview || "",
    createdAt: chat.createdAt,
    updatedAt: chat.updatedAt,
  };
}

function selectedChatIdFromUrl() {
  return new URL(window.location.href).searchParams.get("chat") || "";
}

export function updateChatUrl(chatId: string, mode: Exclude<HistoryMode, "none">) {
  const url = new URL(window.location.href);
  if (chatId) {
    url.searchParams.set("chat", chatId);
    url.searchParams.set("study", clientLanguage());
  } else {
    url.searchParams.delete("chat");
    url.searchParams.delete("study");
  }
  const next = `${url.pathname}${url.search}${url.hash}`;
  if (mode === "push") window.history.pushState({}, "", next);
  else window.history.replaceState({}, "", next);
}

export function useChatNavigation() {
  const [chats, setChats] = useState<AiChatClientSummary[]>([]);
  const [chat, setChat] = useState<AiChatClientDetail | null>(null);
  const [nativeLanguage, setNativeLanguage] = useState<string>();
  const [dictation, setDictation] = useState<{ provider: string | null; language?: string }>({ provider: null });
  const [generationConfigured, setGenerationConfigured] = useState(false);
  const [initialLoading, setInitialLoading] = useState(true);
  const [openingChatId, setOpeningChatId] = useState("");
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [error, setError] = useState("");
  const openRequestId = useRef(0);
  const openController = useRef<AbortController | null>(null);
  const refreshRequestId = useRef(0);

  const applyList = useCallback((list: Awaited<ReturnType<typeof loadChatList>>) => {
    setChats(list.chats);
    setNativeLanguage(list.nativeLanguage);
    setGenerationConfigured(list.generationConfigured);
    setDictation({ provider: list.dictationProvider ?? null, language: list.dictationLanguage });
  }, []);

  const openChat = useCallback(async (chatId: string, historyMode: HistoryMode = "push") => {
    const requestId = ++openRequestId.current;
    openController.current?.abort();
    const controller = new AbortController();
    openController.current = controller;
    setOpeningChatId(chatId);
    setError("");
    try {
      const result = await requestChatDetail(`/api/ai/chats/${chatId}`, {
        signal: controller.signal,
      });
      if (controller.signal.aborted || requestId !== openRequestId.current) return;
      setChat(result.chat);
      setSidebarOpen(false);
      if (historyMode !== "none") updateChatUrl(chatId, historyMode);
    } catch (reason) {
      if (controller.signal.aborted || requestId !== openRequestId.current) return;
      setError(reason instanceof Error ? reason.message : "Could not open this chat.");
    } finally {
      if (requestId === openRequestId.current) {
        setOpeningChatId("");
        if (openController.current === controller) openController.current = null;
      }
    }
  }, []);

  useEffect(() => {
    const requestId = ++openRequestId.current;
    const controller = new AbortController();
    openController.current = controller;
    void (async () => {
      try {
        const list = await loadChatList(controller.signal);
        if (controller.signal.aborted || requestId !== openRequestId.current) return;
        applyList(list);
        const requestedId = selectedChatIdFromUrl();
        const targetId = list.chats.some((item) => item.id === requestedId)
          ? requestedId
          : list.chats[0]?.id || "";
        if (!targetId) {
          setChat(null);
          updateChatUrl("", "replace");
          return;
        }
        setOpeningChatId(targetId);
        const detail = await requestChatDetail(`/api/ai/chats/${targetId}`, {
          signal: controller.signal,
        });
        if (controller.signal.aborted || requestId !== openRequestId.current) return;
        setChat(detail.chat);
        updateChatUrl(targetId, "replace");
      } catch (reason) {
        if (!controller.signal.aborted && requestId === openRequestId.current) {
          setError(reason instanceof Error ? reason.message : "Could not load practice chats.");
        }
      } finally {
        if (requestId === openRequestId.current) {
          setOpeningChatId("");
          setInitialLoading(false);
        }
      }
    })();
    return () => controller.abort();
  }, [applyList]);

  useEffect(() => {
    function restoreUrlChat() {
      const chatId = selectedChatIdFromUrl();
      if (chatId) void openChat(chatId, "none");
    }
    window.addEventListener("popstate", restoreUrlChat);
    return () => window.removeEventListener("popstate", restoreUrlChat);
  }, [openChat]);

  useEffect(() => () => openController.current?.abort(), []);
  const refreshWorkspace = useCallback(async (
    chatId: string,
    signal?: AbortSignal,
    options?: AiChatRefreshOptions,
  ): Promise<AiChatClientDetail | null> => {
    const requestGuard = openRequestId.current;
    const refreshId = ++refreshRequestId.current;
    const isCurrent = () => !signal?.aborted && requestGuard === openRequestId.current
      && refreshId === refreshRequestId.current;
    try {
      const [detail, list] = await Promise.all([
        requestChatDetail(`/api/ai/chats/${chatId}`, { signal }),
        options?.detailOnly
          ? Promise.resolve(null)
          : loadChatList(signal),
      ]);
      if (!isCurrent() || (options?.acceptDetail && !options.acceptDetail(detail.chat))) return null;
      setChat((current) => current?.id === chatId ? detail.chat : current);
      if (list) {
        applyList(list);
      } else {
        setChats((current) => [
          asSummary(detail.chat),
          ...current.filter((item) => item.id !== detail.chat.id),
        ]);
      }
      setError("");
      return detail.chat;
    } catch (reason) {
      if (!options?.quiet && isCurrent()) {
        setError(reason instanceof Error ? reason.message : "Could not refresh this chat.");
      }
      return null;
    }
  }, [applyList]);

  function interruptOpening() {
    openController.current?.abort();
    setOpeningChatId("");
    return ++openRequestId.current;
  }

  return {
    chats, setChats, chat, setChat, nativeLanguage, dictation, generationConfigured, initialLoading, openingChatId,
    sidebarOpen, setSidebarOpen, error, setError, openChat, interruptOpening, openRequestId, refreshWorkspace,
  };
}
