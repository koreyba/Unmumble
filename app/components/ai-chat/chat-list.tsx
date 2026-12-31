import { useTranslate } from "@/app/components/interface-language";
import { MoreIcon } from "@/app/components/ai-chat-icons";
import { IconButton, ListSkeleton } from "@/app/components/ui";
import type { AiChatClientSummary } from "@/lib/ai-chat/client";
import { memo, useMemo } from "react";

function chatListTime(value: string, today: string) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  const sameDay = date.toDateString() === today;
  return sameDay
    ? date.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })
    : date.toLocaleDateString([], { month: "short", day: "numeric" });
}

type ListProps = {
  chats: AiChatClientSummary[];
  today: string;
  initialLoading: boolean;
  activeId?: string;
  openingChatId: string;
  openChat: (id: string) => void;
  openMenu: (id: string) => void;
};

// Drafts and dictation update on each keystroke. Only list changes need to rebuild the rows.
export const ChatList = memo(function ChatList({
  chats, today, initialLoading, activeId, openingChatId, openChat, openMenu,
}: ListProps) {
  const t = useTranslate();
  const times = useMemo(() => chats.map(item => chatListTime(item.updatedAt, today)), [chats, today]);
  return (
    <nav aria-busy={initialLoading} aria-label={t("chat.list")} className="ai-chat-list">
      {initialLoading ? (
        <ListSkeleton label={t("chat.loading")} rows={3} />
      ) : chats.length === 0 ? (
        <p className="ai-chat-list-empty">{t("chat.empty")}</p>
      ) : (
        <ul>
          {chats.map((item, index) => (
            <li className="ai-chat-list-row" key={item.id}>
              <button
                aria-current={activeId === item.id ? "page" : undefined}
                className={activeId === item.id ? "ai-chat-list-item active" : "ai-chat-list-item"}
                disabled={openingChatId === item.id}
                onClick={() => void openChat(item.id)}
                type="button"
              >
                <strong>{item.title}</strong>
                {item.preview && <span className="ai-chat-list-preview">{item.preview}</span>}
                <span className="ai-chat-list-meta">
                  {t(item.messageCount === 1 ? "chat.message" : "chat.messages", { count: item.messageCount })}
                  {times[index] ? ` · ${times[index]}` : ""}
                </span>
              </button>
              <IconButton
                aria-haspopup="dialog"
                className="ai-chat-list-menu"
                label={t("chat.actionsFor", { title: item.title })}
                onClick={() => openMenu(item.id)}
                variant="ghost"
              >
                <MoreIcon />
              </IconButton>
            </li>
          ))}
        </ul>
      )}
    </nav>
  );
});
