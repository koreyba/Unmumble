import { PhraseWorkspace } from "@/app/components/phrase-workspace";

export default async function LibraryPage({
  searchParams,
}: {
  searchParams: Promise<{ view?: string }>;
}) {
  const { view } = await searchParams;
  if (view === "focus") return <PhraseWorkspace surface="library" focus />;
  return <PhraseWorkspace surface="library" />;
}
