import { useCallback, useEffect, useRef, useState } from "react";

type Integration = {
  provider: "deepl";
  label: string;
  configured: boolean;
  source: "integrations" | "default" | null;
};
type IntegrationsResponse = { integrations?: Integration[]; error?: string };

const statusFailure = "Could not check integrations.";

export function useDeepLKey(refreshLanguages: () => Promise<void>) {
  const [integration, setIntegration] = useState<Integration | null>(null);
  const [key, setKey] = useState("");
  const [busy, setBusy] = useState(false);
  const [keyError, setKeyError] = useState("");
  const [keyNotice, setKeyNotice] = useState("");

  const keyResult = useRef<HTMLDivElement>(null);
  const keySummary = useRef<HTMLElement>(null);
  const keyAction = useRef(false);

  const loadStatus = useCallback(async () => {
    const response = await fetch("/api/integrations", { cache: "no-store" });
    const data = await response.json() as IntegrationsResponse;
    if (!response.ok) throw new Error(data.error || statusFailure);
    setIntegration(data.integrations?.[0] || null);
  }, []);

  const reportStatusError = useCallback((reason: unknown) => {
    setKeyError(reason instanceof Error ? reason.message : statusFailure);
  }, []);

  // Disabling or removing the submit button can leave keyboard focus on the document.
  useEffect(() => {
    if (!keyAction.current || !(keyError || keyNotice)) return;
    keyAction.current = false;
    if (document.activeElement === document.body) keySummary.current?.focus({ preventScroll: true });
    keyResult.current?.scrollIntoView({ block: "nearest" });
  }, [keyError, keyNotice]);

  async function changeKey(action: "save" | "remove") {
    const saving = action === "save";
    if (saving && !key.trim()) return;
    const failure = saving ? "Could not save the API key." : "Could not delete the API key.";
    keyAction.current = true;
    setBusy(true);
    setKeyError("");
    setKeyNotice("");
    try {
      const response = saving
        ? await fetch("/api/integrations", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ provider: "deepl", key: key.trim() }),
          })
        : await fetch("/api/integrations?provider=deepl", { method: "DELETE" });
      const data = await response.json() as IntegrationsResponse;
      if (!response.ok) throw new Error(data.error || failure);
      setKey("");
      if (saving) {
        setIntegration((current) => current
          ? { ...current, configured: true, source: "integrations" }
          : { provider: "deepl", label: "DeepL", configured: true, source: "integrations" });
        setKeyNotice("settings.savedKey");
      } else {
        const updated = data.integrations?.[0];
        setIntegration((current) => current
          ? {
              ...current,
              configured: updated?.configured ?? false,
              source: updated?.source ?? null,
            }
          : null);
        setKeyNotice(updated?.source === "default" ? "settings.removedKey" : "settings.deletedKey");
      }
      await refreshLanguages();
    } catch (reason) {
      setKeyError(reason instanceof Error ? reason.message : failure);
    } finally {
      setBusy(false);
    }
  }

  return {
    loadStatus,
    reportStatusError,
    form: {
      integration, key, setKey, busy, keySummary,
      saveKey: () => changeKey("save"),
      removeKey: () => changeKey("remove"),
    },
    feedback: { keyError, keyNotice, keyResult },
  };
}

export type DeepLForm = ReturnType<typeof useDeepLKey>["form"];
export type DeepLFeedback = ReturnType<typeof useDeepLKey>["feedback"];
