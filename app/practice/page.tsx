import { PhraseWorkspace } from "@/app/components/phrase-workspace";

export default async function PracticePage({
  searchParams,
}: {
  searchParams: Promise<{ view?: string }>;
}) {
  const { view } = await searchParams;
  if (view === "focus") return <PhraseWorkspace surface="practice" focus />;
  return <PhraseWorkspace surface="practice" />;
}
