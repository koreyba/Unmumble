import { localizedMetadata } from "@/lib/page-metadata";
import { AiPracticeChat } from "@/app/components/ai-practice-chat";
import { isFocusView, type ViewPageProps } from "@/app/components/focus-view";

export const generateMetadata = () => localizedMetadata("/chat");

export default async function ChatPage({ searchParams }: ViewPageProps) {
  if (isFocusView((await searchParams).view)) return <AiPracticeChat focus />;
  return <AiPracticeChat />;
}
