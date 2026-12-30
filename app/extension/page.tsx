import { SiteNavigation } from "@/app/components/site-navigation";
import { ExtensionGuide } from "./extension-guide";
import "./extension-guide.css";

export default function ExtensionPage() {
  return (
    <>
      <SiteNavigation active="extension" focus />
      <ExtensionGuide />
    </>
  );
}
