import type { ReactNode } from "react";
import type { TemplateId } from "@/lib/ai-chat/exercise/templates/contract";

/**
 * Stroke icons used by the AI Chat surface. They match the navigation icon set
 * (24px grid, 1.8 stroke, round caps) and inherit `currentColor`, so they follow
 * every button variant in both themes. Purely decorative: the owning control
 * carries the accessible name.
 */
function ChatIcon({ children, size = 20 }: Readonly<{ children: ReactNode; size?: number }>) {
  return (
    <svg
      aria-hidden="true"
      fill="none"
      focusable="false"
      height={size}
      stroke="currentColor"
      strokeLinecap="round"
      strokeLinejoin="round"
      strokeWidth="1.9"
      viewBox="0 0 24 24"
      width={size}
    >
      {children}
    </svg>
  );
}

const exercisePaths: Record<TemplateId, string> = {
  "gap-select": "M5 4h14a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2ZM7 8.5h3m4-1 1.5 1.7L17 7.5M6 17h12M6 21h7",
  "gap-buttons": "M4 5h16M4 10h10M4 15h6v5H4zM14 15h6v5h-6z",
  "gap-input": "M4 5h16v14H4zM10 8h4m-2 0v8m-2 0h4",
  "match-translations": "M3 8h17l-4-4m5 12H4l4 4",
  flashcards: "M5 16 2.5 6a2 2 0 0 1 1.4-2.4L14 1.4M9 6h10a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H9a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2ZM11 12h6m-6 4h4",
  "build-sentence": "M3 5h7v5H3zM14 5h7v5h-7zM3 14h12v5H3zM19 14v5",
};

export function ExerciseIcon({ template }: Readonly<{template?: TemplateId}>) {
  if (template) return <ChatIcon><path d={exercisePaths[template]} /></ChatIcon>;
  return <ChatIcon><rect x="4" y="3" width="16" height="18" rx="3" /><path d="m8 9 1.3 1.3L12 7.5M14.5 9H16M8 15h8" /></ChatIcon>;
}

export function MicrophoneIcon() {
  return (
    <ChatIcon>
      <rect x="9" y="2" width="6" height="13" rx="3" />
      <path d="M5 10v2a7 7 0 0 0 14 0v-2M12 19v3" />
    </ChatIcon>
  );
}

export function CancelDownloadIcon({ fraction }: { fraction?: number }) {
  return (
    <ChatIcon size={28}>
      <circle cx="12" cy="12" r="10" opacity=".22" />
      <circle
        className={fraction === undefined ? "dictation-ring-busy" : undefined}
        cx="12" cy="12" r="10" pathLength="100" strokeDasharray="100"
        strokeDashoffset={fraction === undefined ? 72 : 100 * (1 - fraction)}
        transform="rotate(-90 12 12)"
      />
      <path d="m9 9 6 6m0-6-6 6" />
    </ChatIcon>
  );
}

export function SendIcon() {
  return <ChatIcon><path d="M12 19V5M5.5 11.5 12 5l6.5 6.5" /></ChatIcon>;
}

export function StopIcon() {
  return (
    <ChatIcon>
      <rect fill="currentColor" height="11" rx="2.5" stroke="none" width="11" x="6.5" y="6.5" />
    </ChatIcon>
  );
}

export function ExpandIcon() {
  return <ChatIcon size={18}><path d="M14 4h6v6M10 20H4v-6M20 4l-7 7M4 20l7-7" /></ChatIcon>;
}

export function CloseIcon() {
  return <ChatIcon size={20}><path d="M6 6l12 12M18 6 6 18" /></ChatIcon>;
}

export function MenuIcon() {
  return <ChatIcon size={18}><path d="M4 7h16M4 12h16M4 17h10" /></ChatIcon>;
}

export function PlusIcon() {
  return <ChatIcon size={18}><path d="M12 5v14M5 12h14" /></ChatIcon>;
}

export function ArrowDownIcon() {
  return <ChatIcon size={16}><path d="M12 5v14M5.5 12.5 12 19l6.5-6.5" /></ChatIcon>;
}

export function RetryIcon() {
  return <ChatIcon size={16}><path d="M4 12a8 8 0 1 1 2.6 5.9M4 18v-5h5" /></ChatIcon>;
}

export function TranslateIcon() {
  return <ChatIcon size={18}><path d="M4 6h9M8.5 4v2M6 6c.5 3 2.5 5.5 5.5 7M11.5 6c-.5 3-2.5 5.5-6 7.5M13 20l4-9 4 9M14.4 17h5.2" /></ChatIcon>;
}

export function BookmarkPlusIcon() {
  return <ChatIcon size={18}><path d="M7 4h10a1 1 0 0 1 1 1v15l-6-3.6L6 20V5a1 1 0 0 1 1-1zM12 8v5M9.5 10.5h5" /></ChatIcon>;
}

export function SparkleIcon({ size = 24 }: Readonly<{ size?: number }>) {
  return (
    <ChatIcon size={size}>
      <path d="M12 3.5c.6 4.6 3.4 7.4 8 8-4.6.6-7.4 3.4-8 8-.6-4.6-3.4-7.4-8-8 4.6-.6 7.4-3.4 8-8z" />
    </ChatIcon>
  );
}

export function MessageIcon({ size = 24 }: Readonly<{ size?: number }>) {
  return <ChatIcon size={size}><path d="M20 11.5a7.5 7.5 0 0 1-10.9 6.7L4 20l1.4-4.3A7.5 7.5 0 1 1 20 11.5z" /></ChatIcon>;
}

export function MoreIcon() {
  return (
    <ChatIcon size={20}>
      <circle cx="5.5" cy="12" fill="currentColor" r="1.4" stroke="none" />
      <circle cx="12" cy="12" fill="currentColor" r="1.4" stroke="none" />
      <circle cx="18.5" cy="12" fill="currentColor" r="1.4" stroke="none" />
    </ChatIcon>
  );
}

export function PencilIcon() {
  return <ChatIcon size={18}><path d="M4 20h4L19 9a2.1 2.1 0 0 0-3-3L5 17zM14 8l3 3" /></ChatIcon>;
}

export function TrashIcon() {
  return <ChatIcon size={18}><path d="M4.5 7h15M10 7V4.5h4V7M6.5 7l.8 12.5h9.4L17.5 7M10 11v5M14 11v5" /></ChatIcon>;
}
