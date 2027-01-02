import { clientLanguage } from "@/lib/learning-language";
import { listenHref } from "../focus-view";
import { useTranslate } from "../interface-language";
import { buttonClassName, cx, PlayIcon } from "../ui";
import { buildTrainerHref } from "./model";

/** A preview phrase has no account id. Open it like a public listening link. */
export function PhrasePlayLink({ text, phraseId, onOpen, className }: Readonly<{
  text: string;
  phraseId?: string;
  onOpen?: () => void;
  className?: string;
}>) {
  const t = useTranslate();
  return (
    <a
      aria-label={`${t("phrase.open")}: ${text}`}
      className={buttonClassName({
        variant: "soft", size: "sm", pill: true, icon: true,
        className: cx("ui-play", "phrase-row__play", className),
      })}
      href={phraseId ? buildTrainerHref(phraseId, text, true) : listenHref(text, clientLanguage())}
      onClick={onOpen}
    >
      <PlayIcon size={14} />
    </a>
  );
}
