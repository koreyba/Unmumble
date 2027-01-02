import type { PracticeTabId } from "./workspace/model";

export function practicePath(tab: PracticeTabId) {
  return "/practice?tab=" + tab;
}

/** Only carry navigation state with the same meaning in another course.
 * A null destination hides both the compact and the settings switch. */
export function courseSwitchTarget(
  { pathname, search, hash }: Pick<Location, "pathname" | "search" | "hash">,
  practiceTab?: PracticeTabId,
): string | null {
  const path = pathname.replace(/\/$/, "") || "/";
  const query = new URLSearchParams(search);
  switch (path) {
    case "/practice":
      // Use the visible tab, even when it differs from an old deep link.
      // During onboarding and before restoring the tab there is no target.
      return practiceTab && !query.has("save") ? practicePath(practiceTab) : null;
    case "/videos":
      return query.has("video") || query.has("save") ? null : path;
    case "/settings":
    case "/integrations": {
      const section = query.get("section");
      if (section === "notifications" || section === "chat") return path + "?section=" + section;
      return hash === "#subscription" ? path + hash : path;
    }
    case "/chat":
      // Chat automatically opens the current course's most recent thread.
      // Its thread ID and study parameter must not follow the user.
    case "/":
    case "/ai":
    case "/library":
    case "/progress":
      return path;
    default:
      return null;
  }
}
