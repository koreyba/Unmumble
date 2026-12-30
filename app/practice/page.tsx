import { localizedMetadata } from "@/lib/page-metadata";
import { PhraseWorkspace } from "@/app/components/phrase-workspace";
import { isFocusView } from "@/app/components/focus-view";

export const generateMetadata = () => localizedMetadata("/practice");

export default async function PracticePage({ searchParams }: { searchParams: Promise<{ view?: string; tour?: string }> }) {
  const { view, tour } = await searchParams;
  if (tour === "1") return <PhraseWorkspace key="tour" surface="practice" focus tour />;
  if (isFocusView(view)) return <PhraseWorkspace surface="practice" focus />;
  return <PhraseWorkspace surface="practice" />;
}
