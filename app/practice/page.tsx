import { PhraseWorkspace } from "@/app/components/phrase-workspace";
import { isFocusView, type ViewPageProps } from "@/app/components/focus-view";

export default async function PracticePage({ searchParams }: ViewPageProps) {
  const { view } = await searchParams;
  if (isFocusView(view)) return <PhraseWorkspace surface="practice" focus />;
  return <PhraseWorkspace surface="practice" />;
}
