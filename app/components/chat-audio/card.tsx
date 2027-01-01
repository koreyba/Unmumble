import { memo, useState, useSyncExternalStore } from "react";
import { audioKey, audioStatus, observeAudio } from "@/lib/chat-audio/cache";
import type { AudioAttachment } from "@/lib/chat-audio/contract";
import { useTranslate } from "../interface-language";
import { Card, SpeakerIcon } from "../ui";
import { VoiceModelDownloadWidget } from "./download";
import { useSpeechModel } from "./model";
import { ListeningPassageWidget, type PassageProps } from "./player";
import { Demo, SamplePace, VoiceAction, VoiceLabel } from "./preferences";
import "./style.css";

type Props = { accountId: string; chatId: string; messageId: string; audio: AudioAttachment };

function Passage(props: Readonly<PassageProps>) {
  const model = useSpeechModel();
  const cacheStatus = useSyncExternalStore(observeAudio, () => audioStatus(props.clipKey), () => "missing" as const);
  const cached = cacheStatus === "available";
  // Only the message whose download button was pressed may continue to synthesis.
  const [continueOnce, setContinueOnce] = useState(false);
  if (!model && !cached) return null;
  if (model?.supported && !model.ready && !cached) {
    return <VoiceModelDownloadWidget voice={props.audio.voice} onReady={() => setContinueOnce(true)} />;
  }
  return <ListeningPassageWidget {...props} cacheStatus={cacheStatus} modelReady={!!model?.ready}
    stateFailed={!!model?.failed} continueOnce={continueOnce} onConsumed={() => setContinueOnce(false)} />;
}

export const ChatAudioCard = memo(function ChatAudioCard({ accountId, chatId, messageId, audio }: Readonly<Props>) {
  const t = useTranslate();
  if ("text" in audio) {
    const key = audioKey(accountId, chatId, messageId, audio);
    return <Passage key={key} accountId={accountId} chatId={chatId} audio={audio} clipKey={key} />;
  }
  const title = t("speech.voices");
  return <Card as="section" flat className="chat-exercise speech-card" aria-label={title}>
    <div className="exercise-heading"><strong><SpeakerIcon />{title}</strong></div>
    {"reset" in audio ? <VoiceAction accountId={accountId} preference={null} /> : <>
      <SamplePace speed={audio.speed} />
      {[...new Set(audio.samples)].map(voice => (
        <div className="speech-row speech-sample" key={voice}>
          <VoiceLabel voice={voice} />
          <Demo voice={voice} />
          <VoiceAction accountId={accountId} preference={{ voice, speed: audio.speed }} />
        </div>
      ))}
    </>}
  </Card>;
});
