import { createRoot } from "react-dom/client";
import { useEffect } from "react";
import "@/app/globals.css";
import { HomeLanding } from "@/app/components/home-landing";
import { PhraseWorkspace } from "@/app/components/phrase-workspace";
import { AiPracticeChat } from "@/app/components/ai-practice-chat";
import { InterfaceLanguageProvider } from "@/app/components/interface-language";
import Videos from "@/app/videos/page";
import Progress from "@/app/progress/page";
import Settings from "@/app/integrations/page";
import { NotificationSettings } from "@/app/integrations/reminder-settings";
import Logout from "@/app/logout/page";
import Privacy from "@/app/privacy/page";
import Terms from "@/app/terms/page";
import DeleteAccount from "@/app/delete-account/page";
import Assistant from "@/app/ai/page";
import Extension from "@/app/extension/page";
import "./mobile.css";

// Use the shared client components directly. The web page wrappers include
// server-only metadata, headers and asynchronous search parameters.
const searchParams = Promise.resolve(Object.fromEntries(new URLSearchParams(location.search)));
const routes = {
  "/": HomeLanding,
  "/practice": () => <PhraseWorkspace surface="practice" focus tour={new URLSearchParams(location.search).get("tour") === "1"} />,
  "/library": () => <PhraseWorkspace surface="library" focus />,
  "/progress": Progress,
  "/videos": Videos, "/chat": () => <AiPracticeChat focus askBeforeChat={window.Capacitor?.isNativePlatform()} />,
  "/settings": window.unmumbleReminders && new URLSearchParams(location.search).get("section") === "notifications"
    ? () => <NotificationSettings bridge={window.unmumbleReminders} /> : Settings,
  "/integrations": Settings, "/logout": Logout,
  "/privacy": Privacy, "/ai": Assistant, "/extension": Extension,
  "/terms": Terms, "/delete-account": DeleteAccount,
};
const path = location.pathname.replace(/\/$/, "") || "/";
const Page = routes[path] ?? HomeLanding;

function MobileApp() {
  useEffect(() => {
    window.dispatchEvent(new Event("unmumble:ready"));
  }, []);
  return <InterfaceLanguageProvider lang="en" catalog={null}>
    <Page searchParams={searchParams} />
  </InterfaceLanguageProvider>;
}

if (path === "/trainer") {
  location.replace("/trainer.html" + location.search + location.hash);
} else {
  createRoot(document.getElementById("root")).render(<MobileApp />);
}
