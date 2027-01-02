import { LearningLanguage } from "./learning-language";
import { useTranslate } from "@/app/components/interface-language";
import { ButtonLink, ProgressIcon } from "@/app/components/ui";

export function SignedInSiteAccount({ progressActive = false }: Readonly<{ progressActive?: boolean }>) {
  const t = useTranslate();
  return (
    <>
      <LearningLanguage compact />
      <ButtonLink className="site-progress" href="/progress" native variant="ghost"
        aria-current={progressActive ? "page" : undefined} aria-label={t("progress.title")} title={t("progress.title")}>
        <ProgressIcon size={20} />
        <span>{t("progress.title")}</span>
      </ButtonLink>
    </>
  );
}
