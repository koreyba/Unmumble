import { AiPracticeChat } from "@/app/components/ai-practice-chat";
import type { ViewPageProps } from "@/app/components/focus-view";

export default async function ChatPage({ searchParams }: ViewPageProps) {
  if ((await searchParams).view === "focus") return <AiPracticeChat focus />;
  return <AiPracticeChat />;
}
