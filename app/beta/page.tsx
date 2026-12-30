import type { Metadata } from "next";
import { SiteNavigation } from "@/app/components/site-navigation";
import { Message } from "@/app/components/interface-language";
import { ArrowUpRightIcon, ButtonLink } from "@/app/components/ui";
import { socialPreviewMetadata } from "@/lib/social-preview";
import "./beta.css";

const title = "Join the Unmumble Android beta";
const description = "Help test Unmumble on Android. Join the group, then sign up on Google Play.";
const preview = socialPreviewMetadata();

// Google Groups’ own sign-in link returns guests to the Groups homepage.
const group = "https://groups.google.com/g/unmumble-android-beta/about";
const groupSignIn = "https://accounts.google.com/ServiceLogin?continue=" + encodeURIComponent(group);

export const metadata: Metadata = {
  title,
  description,
  openGraph: { ...preview.openGraph, title, description, url: "/beta" },
  twitter: { ...preview.twitter, title, description },
};

export default function AndroidBetaPage() {
  return (
    <>
      <SiteNavigation active="beta" focus account={null} />
      <main className="page-shell android-beta">
        <header className="page-header">
          <h1><Message id="beta.title" /></h1>
          <p><Message id="beta.account" /></p>
        </header>
        <ol>
          <li>
            <p><Message id="beta.groupHint" /></p>
            <ButtonLink
              href={groupSignIn}
              target="_blank" rel="noopener noreferrer" variant="primary" size="lg" block
            >
              <Message id="beta.group" /> <ArrowUpRightIcon />
            </ButtonLink>
          </li>
          <li>
            <p><Message id="beta.playHint" /></p>
            <ButtonLink
              href="https://play.google.com/apps/testing/online.unmumble.app"
              target="_blank" rel="noopener noreferrer" variant="primary" size="lg" block
            >
              <Message id="beta.play" /> <ArrowUpRightIcon />
            </ButtonLink>
          </li>
        </ol>
        <p><Message id="beta.duration" /></p>
      </main>
    </>
  );
}
