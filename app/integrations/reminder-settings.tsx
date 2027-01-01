import { useEffect, useRef, useState } from "react";
import { useInterfaceLanguage, useTranslate } from "@/app/components/interface-language";
import { SiteNavigation } from "@/app/components/site-navigation";
import { Button, ButtonLink, Card, Field, Skeleton, Switch, TextInput } from "@/app/components/ui";
import { readAccountSession, signInHref } from "@/lib/client-session";

type Settings = { enabled: boolean; blocked: boolean; signedIn: boolean; minute: number; generation: number };

interface ReminderBridge {
  read(): Promise<Settings>;
  save(input: { enabled: boolean; minute: number; language: string; generation: number }): Promise<Settings>;
  openSettings(): Promise<void>;
}

declare global {
  interface Window {
    unmumbleReminders?: ReminderBridge;
  }
}

function timeValue(minute: number) {
  return [Math.floor(minute / 60), minute % 60].map(part => String(part).padStart(2, "0")).join(":");
}

export function NotificationSettings({ bridge }: Readonly<{ bridge: ReminderBridge }>) {
  const t = useTranslate();
  const language = useInterfaceLanguage()?.lang ?? "en";
  const [settings, setSettings] = useState<Settings>();
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<"read" | "save">();
  const [retry, setRetry] = useState(0);
  const revision = useRef(0);

  useEffect(() => {
    let active = true;
    function refresh() {
      if (document.hidden) return;
      const request = ++revision.current;
      void bridge.read().then(value => {
        if (!active || request !== revision.current) return;
        setSettings(value);
        setError(previous => previous === "read" ? undefined : previous);
      }).catch(() => {
        if (active && request === revision.current) setError("read");
      });
    }
    refresh();
    document.addEventListener("visibilitychange", refresh);
    return () => {
      active = false;
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [bridge, retry]);

  async function save(enabled: boolean, minute: number) {
    if (!settings) return;
    setSaving(true);
    setError(undefined);
    try {
      // Only a new opt-in needs a live account. Turning reminders off must work offline.
      if (enabled && !settings.enabled) {
        const account = await readAccountSession();
        if (!account || account.id.startsWith("demo:")) {
          setSettings({ ...settings, signedIn: false });
          return;
        }
      }
      setSettings(await bridge.save({ enabled, minute, language, generation: settings.generation }));
    } catch {
      setError("save");
    } finally {
      revision.current++;
      setSaving(false);
    }
  }

  return <>
    <SiteNavigation active="settings" focus />
    <main className="page-shell preferences">
      <header className="page-header">
        <a className="reminder-back" href="/settings"><span aria-hidden="true">←</span> {t("nav.settings")}</a>
        <h1>{t("reminder.title")}</h1>
      </header>
      {!settings && !error && <Skeleton className="settings-skeleton" />}
      {settings && <Card className="reminder-settings">
        <div>
          <Switch checked={settings.enabled} disabled={saving || (!settings.enabled && (!settings.signedIn || settings.blocked))}
            aria-describedby="reminder-hint" onCheckedChange={enabled => void save(enabled, settings.minute)}>
            {t("reminder.channel")}
          </Switch>
          <p id="reminder-hint">{t("reminder.hint")}</p>
        </div>
        {!settings.signedIn ? (
          <ButtonLink native href={signInHref("/settings?section=notifications")}>{t("chat.signIn")}</ButtonLink>
        ) : <>
          <Field label={t("reminder.time")} htmlFor="review-time" hint={t("reminder.window")}>
            <TextInput id="review-time" type="time" required value={timeValue(settings.minute)}
              disabled={saving || (settings.enabled && settings.blocked)}
              onChange={event => {
                const value = event.currentTarget.valueAsNumber;
                if (Number.isFinite(value)) void save(settings.enabled, value / 60000);
              }} />
          </Field>
          {settings.blocked && <div className="settings-line">
            <p role="status">{t("reminder.blocked")}</p>
            <Button onClick={() => void bridge.openSettings().catch(() => setError("save"))}>{t("reminder.android")}</Button>
          </div>}
        </>}
      </Card>}
      {error && <p role="alert">{t("reminder.error")}</p>}
      {error === "read" && <Button onClick={() => setRetry(value => value + 1)}>{t("repeat.retry")}</Button>}
    </main>
  </>;
}
