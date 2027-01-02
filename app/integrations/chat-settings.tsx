import { useEffect, useState } from "react";
import { useTranslate } from "@/app/components/interface-language";
import { SignedInSiteAccount } from "@/app/components/signed-in-site-account";
import { SiteNavigation } from "@/app/components/site-navigation";
import { Button, Card, CheckIcon, Field, SelectInput, Skeleton, Switch } from "@/app/components/ui";
import { chatCustomization, englishLevel, type ChatCustomization } from "@/lib/ai-chat/customization/settings";

async function requestSettings(accountId: string, patch?: Partial<ChatCustomization>) {
  const response = await fetch("/api/settings/chat", patch ? {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ accountId, patch }),
  } : { cache: "no-store" });
  if (!response.ok) throw new Error();
  const data = await response.json<{ accountId: string; settings: unknown }>();
  if (data.accountId !== accountId) throw new Error();
  return chatCustomization.parse(data.settings);
}

export function ChatSettings({ accountId }: Readonly<{ accountId: string }>) {
  const t = useTranslate();
  const [settings, setSettings] = useState<ChatCustomization>();
  const [status, setStatus] = useState<"loading" | "ready" | "saving" | "saved" | "loadError" | "saveError">("loading");

  useEffect(() => {
    if (status !== "loading") return;
    let active = true;
    void requestSettings(accountId).then(value => {
      if (!active) return;
      setSettings(value);
      setStatus("ready");
    }).catch(() => { if (active) setStatus("loadError"); });
    return () => { active = false; };
  }, [accountId, status]);

  async function save(patch: Partial<ChatCustomization>) {
    setStatus("saving");
    try {
      setSettings(await requestSettings(accountId, patch));
      setStatus("saved");
    } catch {
      setStatus("saveError");
    }
  }

  return <>
    <SiteNavigation active="settings" focus account={<SignedInSiteAccount />} />
    <main className="page-shell preferences">
      <header className="page-header">
        <a className="settings-back" href="/settings"><span aria-hidden="true">←</span> {t("nav.settings")}</a>
        <h1>{t("chatSettings.title")}</h1>
      </header>
      {status === "loading" && <Skeleton className="settings-skeleton" />}
      {status === "loadError" && <>
        <p role="alert">{t("chatSettings.loadError")}</p>
        <Button onClick={() => setStatus("loading")}>{t("chat.retry")}</Button>
      </>}
      {settings && <Card className="settings-section" aria-busy={status === "saving"}>
        <div>
          <Switch checked={settings.mixEnglish} disabled={status === "saving"}
            aria-describedby="mix-hint" onCheckedChange={mixEnglish => void save({ mixEnglish })}>
            {t("chatSettings.mix")}
          </Switch>
          <p id="mix-hint">{t("chatSettings.mixHint")}</p>
        </div>
        <Field label={t("chatSettings.level")} htmlFor="english-level"
          hint={<span id="level-hint">{t("chatSettings.levelHint")}</span>}>
          <SelectInput id="english-level" value={settings.englishLevel ?? ""} disabled={status === "saving"}
            aria-describedby="level-hint" onChange={event => {
              const level = event.currentTarget.value;
              void save({ englishLevel: level ? englishLevel.parse(level) : null });
            }}>
            <option value="">{t("chatSettings.levelUnset")}</option>
            {englishLevel.options.map(level => (
              <option key={level} value={level}>{level} · {t(`chatSettings.level.${level}`)}</option>
            ))}
          </SelectInput>
        </Field>
        {status === "saveError" && <p role="alert">{t("chatSettings.saveError")}</p>}
        {status === "saved" && <output className="settings-saved"><CheckIcon size={16} />{t("chatSettings.saved")}</output>}
      </Card>}
    </main>
  </>;
}
