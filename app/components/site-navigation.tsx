"use client";

import { LearningLanguage, useCourse } from "./learning-language";
import type { PracticeTabId } from "./workspace/model";
import { observeNavigationLabels } from "@/lib/navigation-labels";
import { useTranslate } from "./interface-language";
import Link from "next/link";
import type { ReactNode } from "react";
import { DefaultAccountWidget } from "./default-account-widget";

export type SiteSection = "home" | "ai" | "beta" | "extension" | "library" | "practice" | "chat" | "videos" | "settings" | "progress";

function NavIcon({ children }: Readonly<{ children: ReactNode }>) {
  return (
    <svg aria-hidden="true" className="site-primary-link-svg" fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" strokeWidth="1.8" viewBox="0 0 24 24">
      {children}
    </svg>
  );
}

const brainHalf = "M12 5.5a3 3 0 0 0-5.97-.4A3.8 3.8 0 0 0 3.8 11a4.25 4.25 0 0 0 .99 7.36A3.7 3.7 0 0 0 12 17.2M6.03 5.1q-.18 1.48 1 2.4m-3.23 3.5q.83-.75 2.12-.85M8 16a3.9 3.9 0 0 0 4-4";

const primaryLinks: Array<{ href: string; label: string; section: SiteSection; icon: ReactNode }> = [
  {
    href: "/library",
    label: "nav.library",
    section: "library",
    icon: <NavIcon><path d="M12 6.4Q8 3.2 2.5 4.7v13.8Q8 17 12 20q4-3 9.5-1.5V4.7Q16 3.2 12 6.4V20" /></NavIcon>,
  },
  {
    href: "/practice",
    label: "library.practice",
    section: "practice",
    icon: (
      <NavIcon>
        <path d={brainHalf} />
        <path d={brainHalf} transform="translate(24 0) scale(-1 1)" />
        <path d="M12 5.5v11.7" />
      </NavIcon>
    ),
  },
  {
    href: "/chat",
    label: "chat.title",
    section: "chat",
    icon: <NavIcon><path d="M20 11.5a7.5 7.5 0 0 1-10.9 6.7L4 20l1.4-4.3A7.5 7.5 0 1 1 20 11.5z" /></NavIcon>,
  },
  {
    href: "/videos",
    label: "nav.videos",
    section: "videos",
    icon: <NavIcon><rect height="14" rx="3" width="18" x="3" y="5" /><path d="m10 9.5 5 2.5-5 2.5z" /></NavIcon>,
  },
  {
    href: "/settings",
    label: "nav.settings",
    section: "settings",
    icon: <NavIcon><path d="M4 7h10M18 7h2M4 17h2M10 17h10" /><circle cx="16" cy="7" r="2" /><circle cx="8" cy="17" r="2" /></NavIcon>,
  },
];

export function SiteNavigation({
  active,
  account,
  focus,
  practiceTab,
  disableCourseSwitch,
}: Readonly<{
  focus?: boolean;
  active: SiteSection;
  practiceTab?: PracticeTabId;
  disableCourseSwitch?: boolean;
  account?: ReactNode;
}>) {
  const t = useTranslate();
  const { catalog } = useCourse();
  const NavLink = focus ? "a" : Link;
  return (
    <header className="site-navigation" data-focus={focus || undefined}>
      <div className="site-navigation-inner">
        <div className="site-brand-context">
          <NavLink aria-current={active === "home" ? "page" : undefined} aria-label="Unmumble" className="site-brand" href="/">
            <span aria-hidden="true" className="site-brand-logo" />
          </NavLink>
          <span className="site-beta-badge">{t("nav.beta")}</span>
        </div>
        <nav aria-label={t("nav.primary")} className="site-primary-links" ref={observeNavigationLabels}>
          {primaryLinks.filter(link => link.section !== "library" || catalog).map((link) => (
            <NavLink
              aria-current={active === link.section ? "page" : undefined}
              className="site-primary-link"
              href={link.href}
              key={link.section}
            >
              <span aria-hidden="true" className="site-primary-link-icon">{link.icon}</span>
              <span className="site-primary-link-label">{t(link.label)}</span>
            </NavLink>
          ))}
        </nav>
        <div className="site-account">
          <button
            aria-label={t("nav.theme")}
            aria-pressed="false"
            className="theme-toggle ui-button ui-button--ghost ui-button--icon"
            data-theme-toggle
            suppressHydrationWarning
            type="button"
          >
            <svg aria-hidden="true" className="theme-toggle-sun" fill="none" stroke="currentColor" strokeLinecap="round" strokeWidth="1.9" viewBox="0 0 24 24">
              <circle cx="12" cy="12" r="4" />
              <path d="M12 2.5v2.2M12 19.3v2.2M4.9 4.9l1.6 1.6M17.5 17.5l1.6 1.6M2.5 12h2.2M19.3 12h2.2M4.9 19.1l1.6-1.6M17.5 6.5l1.6-1.6" />
            </svg>
            <svg aria-hidden="true" className="theme-toggle-moon" fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" strokeWidth="1.9" viewBox="0 0 24 24">
              <path d="M20 14.5A8 8 0 1 1 9.5 4a6.5 6.5 0 0 0 10.5 10.5z" />
            </svg>
          </button>
          <LearningLanguage compact practiceTab={practiceTab} disabled={disableCourseSwitch} />
          {account !== undefined ? account : <DefaultAccountWidget active={active} />}
        </div>
      </div>
    </header>
  );
}
