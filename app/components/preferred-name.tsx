"use client";

import { useEffect, useState, type FormEvent } from "react";
import { NAME_LIMIT, normalizeName } from "@/lib/preferred-name";
import { useTranslate } from "./interface-language";
import { Button, CheckIcon, Field, TextInput } from "./ui";

const endpoint = "/api/settings/name";
type Status = "loading" | "loadError" | "ready" | "invalid" | "saving" | "saveError" | "saved";

export function PreferredName({ accountId }: Readonly<{ accountId: string }>) {
  const t = useTranslate();
  const [status, setStatus] = useState<Status>("loading");
  const [saved, setSaved] = useState("");
  const [draft, setDraft] = useState("");

  useEffect(() => {
    if (status !== "loading") return;
    let active = true;
    void (async () => {
      try {
        const response = await fetch(endpoint, { cache: "no-store" });
        const data = await response.json<{ accountId: string; name: string }>();
        if (!active) return;
        if (!response.ok || data.accountId !== accountId || typeof data.name !== "string") {
          setStatus("loadError");
          return;
        }
        setSaved(data.name);
        setDraft(data.name);
        setStatus("ready");
      } catch {
        if (active) setStatus("loadError");
      }
    })();
    return () => { active = false; };
  }, [accountId, status]);

  const busy = status === "loading" || status === "saving" || status === "loadError";
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || draft === saved) return;
    const name = normalizeName(draft);
    if (name === null) {
      setStatus("invalid");
      return;
    }
    setStatus("saving");
    try {
      const response = await fetch(endpoint, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ accountId, name }),
      });
      if (!response.ok || (await response.json<{ name: string }>()).name !== name) {
        setStatus("saveError");
        return;
      }
      setDraft(name);
      setSaved(name);
      setStatus("saved");
    } catch {
      setStatus("saveError");
    }
  }

  return (
    <form className="settings-name" onSubmit={submit}>
      <Field label={t("settings.name")} htmlFor="preferred-name">
        <div className="settings-name-row">
          <TextInput id="preferred-name" autoComplete="given-name" maxLength={NAME_LIMIT}
            aria-describedby="name-hint" invalid={status === "invalid"} disabled={busy}
            value={draft} onChange={event => { setDraft(event.target.value); setStatus("ready"); }} />
          {status === "loadError" ? (
            <Button onClick={() => setStatus("loading")}>{t("chat.retry")}</Button>
          ) : (
            <Button type="submit" variant="primary" loading={status === "saving"} disabled={busy || draft === saved}>
              {t("phrase.save")}
            </Button>
          )}
        </div>
        <p id="name-hint">{t("settings.nameHint")}</p>
      </Field>
      {status === "loadError" && <p role="alert">{t("settings.nameLoadError")}</p>}
      {status === "invalid" && <p role="alert">{t("settings.nameInvalid")}</p>}
      {status === "saveError" && <p role="alert">{t("settings.nameSaveError")}</p>}
      {status === "saved" && <output className="settings-saved"><CheckIcon size={16} />{t("settings.nameSaved")}</output>}
    </form>
  );
}
