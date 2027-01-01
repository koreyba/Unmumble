import { useEffect, useState, useSyncExternalStore } from "react";
import { cacheBytes, clearAudio, observeAudio } from "@/lib/chat-audio/cache";
import { defaultVoice, preferenceSchema, type VoicePreference } from "@/lib/chat-audio/contract";
import { useTranslate } from "../interface-language";
import { Button, Card, SpeakerIcon } from "../ui";
import { ModelControls, ModelRetry, useSpeechModel } from "./model";
import { Demo, SamplePace, VoiceAction, VoiceLabel } from "./preferences";

export function SpeechSettings({ accountId }: Readonly<{ accountId: string }>) {
  const t = useTranslate();
  const model = useSpeechModel();
  const [preference, setPreference] = useState<VoicePreference | null>(null);
  const [error, setError] = useState(false);
  const cached = useSyncExternalStore(observeAudio, () => cacheBytes(accountId), () => 0);
  useEffect(() => {
    if (accountId.startsWith("demo:")) return;
    const controller = new AbortController();
    void fetch("/api/settings/voice", { cache: "no-store", signal: controller.signal }).then(async response => {
      const result = await response.json<{ accountId: string; preference: unknown }>();
      if (!response.ok || result.accountId !== accountId) throw new Error();
      setPreference(preferenceSchema.nullable().parse(result.preference));
    }).catch(() => { if (!controller.signal.aborted) setError(true); });
    return () => controller.abort();
  }, [accountId]);
  if (!model?.supported && !model?.failed && !cached && !preference) return null;
  const { voice, speed } = preference ?? defaultVoice;
  const showSample = model?.supported && !model.ready;
  return <Card as="section" className="speech-card speech-settings" aria-labelledby="speech-title">
    <h2 id="speech-title"><SpeakerIcon />{t("speech.voices")}</h2>
    {!error && <div className={showSample ? "speech-row speech-sample" : "speech-row"}>
      {showSample && <Demo key={voice} voice={voice} />}
      <VoiceLabel voice={voice} speed={!showSample && speed !== 1 ? speed : undefined} />
      {preference && <VoiceAction accountId={accountId} preference={null} onSaved={() => setPreference(null)} />}
    </div>}
    {!error && showSample && <SamplePace speed={speed} saved />}
    <small>{t("speech.askTutor")}</small>
    {model?.failed ? <ModelRetry /> : <ModelControls />}
    <small>{t("speech.retention")}</small>
    {cached > 0 && <Button quietDanger onClick={() => {
      void clearAudio(accountId).catch(() => setError(true));
    }}>{t("speech.clear", { size: (cached / 1e6).toFixed(2) })}</Button>}
    <a href="/kokoro-licenses.html">{t("speech.licenses")}</a>
    {error && <small role="alert">{t("speech.error")}</small>}
  </Card>;
}
