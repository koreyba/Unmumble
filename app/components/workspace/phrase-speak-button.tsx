import { useTranslate } from "@/app/components/interface-language";
import { IconButton, SpeakerIcon, StopIcon } from "@/app/components/ui";

/** Inline pronunciation toggle shared by Library, Practice, and Review rows. */
export function PhraseSpeakButton({
  text,
  speaking,
  onClick,
}: Readonly<{
  text: string;
  speaking: boolean;
  onClick: () => void;
}>) {
  const t = useTranslate();
  return (
    <IconButton
      className="phrase-row__speak"
      data-speaking={speaking || undefined}
      label={t(speaking ? "phrase.stopSpeaking" : "phrase.speak", { phrase: text })}
      onClick={onClick}
      pill
      size="sm"
      variant="ghost"
    >
      {speaking ? <StopIcon /> : <SpeakerIcon />}
    </IconButton>
  );
}
