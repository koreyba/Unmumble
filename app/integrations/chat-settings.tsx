import { useEffect, useRef, useState } from "react";
import { useTranslate } from "@/app/components/interface-language";
import { SignedInSiteAccount } from "@/app/components/signed-in-site-account";
import { SiteNavigation } from "@/app/components/site-navigation";
import { Button, Card, CheckIcon, Field, SelectInput, Skeleton, Switch } from "@/app/components/ui";
import { chatCustomization, englishLevel, type ChatCustomization } from "@/lib/ai-chat/customization/settings";
import { studyFetch } from "@/lib/learning-language";

class AccountChanged extends Error {}

async function requestSettings(accountId: string, patch?: Partial<ChatCustomization>) {
  const response = await studyFetch("/api/settings/chat", patch ? {
    method: "PATCH",
    keepalive: true,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ accountId, patch }),
  } : { cache: "no-store" });
  if ([401, 403, 409].includes(response.status)) throw new AccountChanged();
  if (!response.ok) throw new Error();
  const data = await response.json<{ accountId: string; settings: unknown }>();
  if (data.accountId !== accountId) throw new AccountChanged();
  return chatCustomization.parse(data.settings);
}

export function ChatSettings({ accountId }: Readonly<{ accountId: string }>) {
  const t = useTranslate();
  const destination = useRef<string | null>(null);
  const pending = useRef<Partial<ChatCustomization> | null>(null);
  const [settings, setSettings] = useState<ChatCustomization>();
  const [status, setStatus] = useState<"loading" | "ready" | "saving" | "saved" | "loadError" | "saveError">("loading");

  useEffect(() => {
    let active = true;
    void requestSettings(accountId).then(value => {
      if (!active) return;
      setSettings(value);
      setStatus("ready");
    }).catch(() => { if (active) setStatus("loadError"); });
    return () => { active = false; };
  }, [accountId]);

  // Same-tab links unload this page. Wait for the last queued PATCH before leaving.
  useEffect(() => {
    if (status !== "saving") return;
    function deferLink(event: MouseEvent) {
      if (event.defaultPrevented || event.button || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
      const link = event.target instanceof Element && event.target.closest("a[href]");
      if (!(link instanceof HTMLAnchorElement) || link.origin !== location.origin || link.target || link.hasAttribute("download")) return;
      event.preventDefault();
      destination.current = link.href;
    }
    function warnIfQueued(event: BeforeUnloadEvent) {
      if (pending.current && Object.keys(pending.current).length) event.preventDefault();
    }
    document.addEventListener("click", deferLink);
    window.addEventListener("beforeunload", warnIfQueued);
    return () => {
      document.removeEventListener("click", deferLink);
      window.removeEventListener("beforeunload", warnIfQueued);
    };
  }, [status]);

  async function save(patch: Partial<ChatCustomization>) {
    if (!settings) return;
    setSettings(current => current && { ...current, ...patch });
    // Keep controls focused. Fold edits made during a request into the next write.
    if (pending.current) {
      Object.assign(pending.current, patch);
      return;
    }
    setStatus("saving");
    let confirmed = settings;
    let next = patch;
    try {
      do {
        const queued: Partial<ChatCustomization> = {};
        pending.current = queued;
        try {
          confirmed = await requestSettings(accountId, next);
          next = queued;
        } catch (reason) {
          if (reason instanceof AccountChanged || !Object.keys(queued).length) throw reason;
          next = { ...next, ...queued };
        }
      } while (Object.keys(next).length);
      setSettings(confirmed);
      setStatus("saved");
      if (destination.current) window.location.assign(destination.current);
    } catch (reason) {
      if (reason instanceof AccountChanged) {
        pending.current = null;
        setSettings(undefined);
        setStatus("loadError");
        window.location.reload();
        return;
      }
      setSettings(confirmed);
      setStatus("saveError");
    } finally {
      destination.current = null;
      pending.current = null;
    }
  }

  return <>
    <SiteNavigation active="settings" focus account={<SignedInSiteAccount />} disableCourseSwitch={status === "saving"} />
    <main className="page-shell preferences">
      <header className="page-header">
        <a className="settings-back" href="/settings"><span aria-hidden="true">←</span> {t("nav.settings")}</a>
        <h1>{t("chatSettings.title")}</h1>
      </header>
      {status === "loading" && <Skeleton className="settings-skeleton" />}
      {status === "loadError" && <>
        <p role="alert">{t("chatSettings.loadError")}</p>
        <Button onClick={() => window.location.reload()}>{t("chat.retry")}</Button>
      </>}
      {settings && <Card className="settings-section" aria-busy={status === "saving"}>
        <div>
          <Switch checked={settings.mixEnglish}
            aria-describedby="mix-hint" onCheckedChange={mixEnglish => void save({ mixEnglish })}>
            {t("chatSettings.mix")}
          </Switch>
          <p id="mix-hint">{t("chatSettings.mixHint")}</p>
        </div>
        <Field label={t("chatSettings.level")} htmlFor="chat-level"
          hint={<span id="level-hint">{t("chatSettings.levelHint")}</span>}>
          <SelectInput id="chat-level" value={settings.englishLevel ?? ""}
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
