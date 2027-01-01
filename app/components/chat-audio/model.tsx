import { useState, useSyncExternalStore } from "react";
import {
  availabilitySnapshot, changeModel, inspectModel, installModel, modelSnapshot, observeModel, serverSnapshot,
} from "@/lib/chat-audio/model";
import { useTranslate } from "../interface-language";
import { Button } from "../ui";
import "./style.css";

export function useSpeechModel() {
  return useSyncExternalStore(observeModel, availabilitySnapshot, serverSnapshot);
}

export function ModelRetry() {
  const t = useTranslate();
  return <div className="speech-row">
    <small role="alert">{t("speech.error")}</small>
    <Button onClick={() => void inspectModel()}>{t("chat.retry")}</Button>
  </div>;
}

export const mb = (value: number) => Math.ceil(value / 1_000_000);

export function ModelControls({ forPassage, onReady }: Readonly<{
  forPassage?: boolean;
  onReady?: () => void;
}>) {
  const t = useTranslate();
  const state = useSyncExternalStore(observeModel, modelSnapshot, serverSnapshot);
  const [wifiOnly, setWifiOnly] = useState(true);
  const [error, setError] = useState("");
  const [pending, setPending] = useState(false);
  if (!state?.supported || (state.ready && forPassage)) return null;
  const { native, ready, downloading, loaded, total, waitingForWifi } = state;
  const resume = loaded > 0 && loaded < total;
  const remaining = mb(total - loaded);
  async function act(action: "install" | "cancelDownload" | "removeModel") {
    setError("");
    try {
      if (action === "install") {
        if (await installModel(wifiOnly)) onReady?.();
      } else {
        setPending(true);
        await changeModel(action);
      }
    } catch (reason) {
      if (reason instanceof Error && reason.name === "AbortError") return;
      setError(reason instanceof Error && reason.name === "QuotaExceededError" ? "speech.space"
        : action === "install" ? "chat.voiceDownloadFailed" : "speech.error");
    } finally { setPending(false); }
  }
  return <div className="speech-model">
    {downloading ? <>
      <small role="status">{waitingForWifi ? t("speech.wait") : t("chat.voiceDownload", { loaded: mb(loaded), total: mb(total) })}</small>
      <progress className="ui-progress" aria-label={t("speech.modelTitle")} value={loaded} max={total} />
      <Button loading={pending} onClick={() => void act("cancelDownload")}>{t("chat.cancelVoiceDownload")}</Button>
    </> : <>
      {!ready && <>
        <small>{forPassage
          ? t(resume ? "speech.resumeNotice" : "speech.downloadNotice", { size: resume ? remaining : mb(total) })
          : t("speech.notice", { size: mb(total) })}</small>
        {native && <label>
          <input type="checkbox" checked={wifiOnly} onChange={event => setWifiOnly(event.currentTarget.checked)} />
          {t("speech.wifi")}
        </label>}
        <Button disabled={pending} variant="primary" onClick={() => void act("install")}>
          {forPassage ? t(resume ? "speech.resume" : "speech.downloadCreate") : t("speech.download", { size: remaining })}
        </Button>
      </>}
      {!forPassage && loaded > 0 && <Button loading={pending} quietDanger onClick={() => void act("removeModel")}>
        {t("speech.remove", { size: mb(loaded) })}
      </Button>}
    </>}
    {error && <small role="alert">{t(error)}</small>}
  </div>;
}
