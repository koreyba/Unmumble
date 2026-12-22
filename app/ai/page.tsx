import { SiteNavigation } from "@/app/components/site-navigation";
import { AssistantArt } from "@/app/components/assistant-art";
import { Listener } from "@/app/components/listener";
import { ConnectionGuide } from "./connection-guide";
import "./guide.css";

export const metadata = {
  title: "Connect your AI assistant to Unmumble | MCP",
  description: "Connect a remote MCP assistant to Unmumble to save phrases, review vocabulary and start listening practice.",
};

function Conversation() {
  return (
    <div className="guide-art" aria-hidden="true">
      <AssistantArt />
      <Listener />
    </div>
  );
}

export default function AiPage() {
  return (
    <>
      <SiteNavigation active="ai" focus />
      <ConnectionGuide><Conversation /></ConnectionGuide>
    </>
  );
}
