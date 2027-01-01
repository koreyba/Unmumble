import { useEffect, useState, useSyncExternalStore } from "react";
import {
  changeModel, inspectModel, installModel, modelSnapshot, observeModel, serverSnapshot,
} from "@/lib/chat-audio/model";
import { useTranslate } from "../interface-language";
import { Button } from "../ui";
import "./style.css";

export function useSpeechModel() {
  const state = useSyncExternalStore(observeModel, modelSnapshot, serverSnapshot);
  useEffect(() => { void inspectModel(); }, []);
  return state;
}

export const mb = (value: number) => Math.ceil(value / 1_000_000);

export function ModelControls({ forPassage, onReady }: Readonly<{
  forPassage?: boolean;
  onReady?: () => void;
}>) {
  const t = useTranslate();
  const state = useSpeechModel();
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
      <progress value={loaded} max={total} />
      <Button size="sm" loading={pending} onClick={() => void act("cancelDownload")}>{t("chat.cancelVoiceDownload")}</Button>
    </> : <>
      {!ready && <>
        <small>{forPassage
          ? t(resume ? "speech.resumeNotice" : "speech.downloadNotice", { size: resume ? remaining : mb(total) })
          : t("speech.notice", { size: mb(total) })}</small>
        {native && <label>
          <input type="checkbox" checked={wifiOnly} onChange={event => setWifiOnly(event.currentTarget.checked)} />
          {t("speech.wifi")}
        </label>}
        <Button size="sm" disabled={pending} variant="primary" onClick={() => void act("install")}>
          {forPassage ? t(resume ? "speech.resume" : "speech.downloadCreate") : t("speech.download", { size: remaining })}
        </Button>
      </>}
      {!forPassage && loaded > 0 && <Button size="sm" loading={pending} quietDanger onClick={() => void act("removeModel")}>
        {t("speech.remove", { size: mb(loaded) })}
      </Button>}
    </>}
    {error && <small role="alert">{t(error)}</small>}
  </div>;
}
