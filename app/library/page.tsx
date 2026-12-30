import { localizedMetadata } from "@/lib/page-metadata";
import { PhraseWorkspace } from "@/app/components/phrase-workspace";
import { isFocusView, type ViewPageProps } from "@/app/components/focus-view";

export const generateMetadata = () => localizedMetadata("/library");

export default async function LibraryPage({ searchParams }: ViewPageProps) {
  const { view } = await searchParams;
  if (isFocusView(view)) return <PhraseWorkspace surface="library" focus />;
  return <PhraseWorkspace surface="library" />;
}
