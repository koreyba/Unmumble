"use client";

import { useTranslate } from "@/app/components/interface-language";
import { ArrowUpRightIcon, CheckIcon } from "./ui";

export function InstallApp() {
  const t = useTranslate();
  return (
    <button className="install-app" type="button" data-install aria-labelledby="install-action" aria-describedby="install-app-name">
      <span aria-hidden="true" className="install-illustration" />
      <span>
        <strong id="install-app-name">{t("install.app")}</strong>
        <span id="install-action">
          <span data-platform="android">{t("install.android")}</span>
          <span data-platform="ios">{t("install.homeScreen")}</span>
          <ArrowUpRightIcon size={16} />
          <span className="install-complete">{t("install.installed")} <CheckIcon size={15} /></span>
        </span>
      </span>
    </button>
  );
}

export function InstallSettings() {
  return (
    <div className="settings-line install-settings">
      <InstallApp />
    </div>
  );
}
