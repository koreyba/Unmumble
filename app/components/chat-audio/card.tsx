import { markedTranscript, type AudioAttachment } from "@/lib/chat-audio/contract";
import { useTranslate } from "../interface-language";
import { Button, Card, SpeakerIcon } from "../ui";
import { Demo, VoiceAction, VoiceLabel } from "./preferences";
import { Player } from "./player";
import "./style.css";

type Props = {
  accountId: string; chatId: string; messageId: string;
  audio: AudioAttachment; busy: boolean; room: number; inContext: boolean;
  onAsk: (text: string) => void;
};

export function ChatAudioCard({ accountId, chatId, messageId, audio, onAsk, busy, room, inContext }: Readonly<Props>) {
  const t = useTranslate();
  const title = t("text" in audio ? "exercise.audio" : "speech.voices");
  return <Card as="section" flat className="chat-exercise speech-card" aria-label={title}>
    <div className="exercise-heading"><strong><SpeakerIcon />{title}</strong></div>
    {"reset" in audio ? <VoiceAction accountId={accountId} preference={null} />
      : "samples" in audio ? [...new Set(audio.samples)].map(voice => {
        const preference = { voice, speed: audio.speed };
        return <div className="speech-row" key={voice}>
          <VoiceLabel preference={preference} />
          <Demo preference={preference} />
          <VoiceAction accountId={accountId} preference={preference} />
        </div>;
      }) : <>
        <div className="speech-row">
          <VoiceLabel preference={audio} />
          <VoiceAction accountId={accountId} preference={{ voice: audio.voice, speed: audio.speed }} />
        </div>
        <Player audio={audio} accountId={accountId} chatId={chatId} messageId={messageId} />
        <div className="speech-row">
          {["translate", "check"].map(id => {
            const prompt = t("speech.ask." + id) + (inContext ? "" : "\n" + audio.text);
            return <Button key={id} size="sm" variant="soft" disabled={busy || prompt.length > room}
              onClick={() => onAsk(prompt)}>{t(id === "check" ? "speech.check" : "chat.translate")}</Button>;
          })}
        </div>
        <details>
          <summary>{t("speech.transcript")}</summary>
          <p lang="en">{markedTranscript(audio.text, audio.words).map(({ text, mark }, i) =>
            mark ? <mark key={i}>{text}</mark> : text)}</p>
        </details>
      </>}
  </Card>;
}
