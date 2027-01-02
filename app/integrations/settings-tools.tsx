import { clientLanguage, languages } from "@/lib/learning-language";
import { InstallSettings } from "@/app/components/install-app";
import { listenHref } from "@/app/components/focus-view";
import { AppsIcon, ButtonLink, Card, ChevronRightIcon, PlayIcon } from "@/app/components/ui";
import { useTranslate } from "@/app/components/interface-language";

export function SettingsTools({ signedIn }: Readonly<{ signedIn: boolean }>) {
  const t = useTranslate();
  return (
    <Card as="section" aria-labelledby="tools-heading" className="settings-tools">
      <h2 id="tools-heading"><AppsIcon />{t("settings.tools")}</h2>
      <InstallSettings />
      <a className="settings-guide" href="/extension" aria-labelledby="extension-label" aria-describedby="extension-description">
        <span>
          <strong id="extension-label">{t("home.chrome")}</strong>
          <span id="extension-description">{t("extension.settingsHint")}</span>
        </span>
        <ChevronRightIcon size={16} />
      </a>
      <a className="settings-guide" href="/ai" aria-labelledby="assistant-label" aria-describedby="assistant-description">
        <span>
          <strong id="assistant-label">{t("connect.link")}</strong>
          <span id="assistant-description">{t("home.assistantDescription")}</span>
        </span>
        <ChevronRightIcon size={16} />
      </a>
      {signedIn && languages[clientLanguage()].catalog && (
        <section className="settings-tours" aria-labelledby="tours-heading">
          <h3 id="tours-heading">{t("tour.settings")}</h3>
          <div className="settings-card__actions">
            <ButtonLink href="/practice?tour=1" native><PlayIcon size={15} />{t("tour.practice")}</ButtonLink>
            <ButtonLink href={listenHref("figure out") + "&tour=1"} native><PlayIcon size={15} />{t("tour.trainer")}</ButtonLink>
          </div>
        </section>
      )}
    </Card>
  );
}
