import type { VoicePreference } from "@/lib/chat-audio/contract";
import { useTranslate } from "../interface-language";
import { Card, SpeakerIcon } from "../ui";
import { ModelControls } from "./model";
import { Demo, VoiceLabel, voiceName } from "./preferences";

export function VoiceModelDownloadWidget({ voice, onReady }: Readonly<{
  voice: VoicePreference["voice"];
  onReady: () => void;
}>) {
  const t = useTranslate();
  const title = t("speech.modelTitle");
  return <Card as="section" flat className="chat-exercise speech-card speech-download" aria-label={title}>
    <div className="exercise-heading"><strong><SpeakerIcon />{title}</strong></div>
    {(["af_heart", "am_michael"] as const).map(sample => (
      <div key={sample} className="speech-row speech-download-voice">
        <VoiceLabel voice={sample} />
        <Demo voice={sample} identifyVoice />
      </div>
    ))}
    <div className="speech-download-controls">
      <small>{t("speech.narrator", { name: voiceName(voice) })}</small>
      <ModelControls forPassage onReady={onReady} />
    </div>
  </Card>;
}
