import type { Metadata } from "next";
import { SiteNavigation } from "@/app/components/site-navigation";
import { ExtensionGuide } from "./extension-guide";
import "./extension-guide.css";

export const metadata: Metadata = {
  title: "Unmumble Chrome extension | Translate subtitles as you watch",
  description:
    "Install the Unmumble Chrome extension to translate video subtitles in context, listen to pronunciation and save phrases straight to your vocabulary.",
};

export default function ExtensionPage() {
  return (
    <>
      <SiteNavigation active="extension" focus />
      <ExtensionGuide />
    </>
  );
}
