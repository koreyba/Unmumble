import { clientLanguage } from "@/lib/learning-language";
import "../styles/guest-preview.css";
import { signInHref } from "@/lib/client-session";
import { useTranslate } from "./interface-language";
import { ButtonLink } from "./ui";
import type { PracticeTabId } from "./workspace/model";

export function GuestSignInCard({ section, returnTo, selection }: Readonly<{
  section: PracticeTabId | "videos" | "chat";
  returnTo: string;
  selection?: string;
}>) {
  const t = useTranslate();
  return (
    <div className="guest-preview__login">
      <h2>{t(selection ? "preview.save" : "preview.signIn")}</h2>
      {selection
        ? <p lang={clientLanguage()}>{selection}</p>
        : <p aria-live="polite">{t("preview." + section)}</p>}
      <ButtonLink native variant="primary" href={signInHref(returnTo)}>{t("auth.google")}</ButtonLink>
    </div>
  );
}
