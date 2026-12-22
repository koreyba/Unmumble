import { Message } from "@/app/components/interface-language";
import Link from "next/link";
import { AssistantArt } from "./components/assistant-art";
import { ExtensionArt } from "./components/extension-art";
import { HomeFocus } from "./components/home-focus";
import { isFocusView } from "./components/focus-view";
import { SpeechWave, StepIcon } from "./components/landing-art";
import type { Metadata } from "next";
import { homePreviewVideo, socialPreviewMetadata } from "@/lib/social-preview";
import { SiteNavigation } from "@/app/components/site-navigation";
import { ArrowUpRightIcon, ButtonLink } from "@/app/components/ui";

export async function generateMetadata({
  searchParams,
}: {
  searchParams: Promise<{ preview?: string | string[] }>;
}): Promise<Metadata> {
  const { preview } = await searchParams;
  return socialPreviewMetadata(preview, "home");
}

function LearningLoop() {
  return (
    <aside aria-labelledby="learning-loop-heading" className="landing-sound-card">
      <span className="sr-only" id="learning-loop-heading"><Message id="home.loop" /></span>
      <div className="landing-card-topline">
        <span><Message id="home.sound" /></span>
        <span className="landing-card-status"><i aria-hidden="true" /><Message id="home.clear" /></span>
      </div>
      <div aria-hidden="true" className="landing-waveform">
        {[42, 68, 30, 82, 55, 94, 38, 72, 48, 88, 62, 100, 46, 78, 34, 66, 52, 86, 40, 70].map((height, index) => (
          <span key={`${height}-${index}`} style={{ height: `${height}%`, "--i": index } as React.CSSProperties} />
        ))}
      </div>
      <p className="landing-card-message"><Message id="home.tagline" /></p>
      <div className="landing-card-steps">
        <span><Message id="home.listen" /></span>
        <i aria-hidden="true" />
        <span><Message id="home.check" /></span>
        <i aria-hidden="true" />
        <span><Message id="home.repeat" /></span>
        <i aria-hidden="true" />
        <strong><Message id="home.identify" /></strong>
      </div>
    </aside>
  );
}

function ExtensionPromo() {
  return (
    <aside className="home-assistant home-extension" id="chrome-extension" aria-labelledby="home-extension-heading">
      <ExtensionArt />
      <div>
        <h2 id="home-extension-heading"><Message id="home.extensionHeading" /></h2>
        <p><Message id="home.extensionDescription" /></p>
      </div>
      <ButtonLink native href="/extension" variant="primary">
        <Message id="home.extensionLink" /> <ArrowUpRightIcon size={18} />
      </ButtonLink>
    </aside>
  );
}

function AssistantPromo() {
  return (
    <aside className="home-assistant" id="ai-assistant" aria-labelledby="home-assistant-heading">
      <AssistantArt />
      <div>
        <h2 id="home-assistant-heading"><Message id="home.assistantHeading" /></h2>
        <p><Message id="home.assistantDescription" /></p>
      </div>
      <ButtonLink native href="/ai" variant="primary">
        <Message id="home.assistantLink" /> <ArrowUpRightIcon size={18} />
      </ButtonLink>
    </aside>
  );
}

function LandingDetails({ focus = false }: { focus?: boolean }) {
  const LibraryLink = focus ? "a" : Link;
  return (
    <>
      <section aria-labelledby="landing-problem-title" className="landing-problem">
        <div className="landing-section-label landing-reveal"><span>01</span> <Message id="home.why" /></div>
        <div className="landing-problem-grid landing-reveal">
          <h2 id="landing-problem-title"><Message id="home.listening" /> <em><Message id="home.notAlways" /></em> <Message id="home.enough" /></h2>
          <div>
            <p>
              <Message id="home.problem" />
            </p>
            <div aria-hidden="true" className="landing-clarity-scale">
              <div><span><Message id="home.before" /></span><strong><Message id="home.oneSound" /></strong>{focus && <SpeechWave />}</div>
              <i />
              <div><span><Message id="home.after" /></span><strong><Message id="home.clearWords" /></strong>{focus && <SpeechWave separated />}</div>
            </div>
          </div>
        </div>
      </section>

      <section aria-labelledby="landing-method-title" className="landing-method">
        <div className="landing-method-inner">
          <div className="landing-section-label landing-section-label-dark landing-reveal"><span>02</span> <Message id="home.how" /></div>
          <div className="landing-method-heading landing-reveal">
            <h2 id="landing-method-title"><Message id="home.stepsFirst" /><br /><Message id="home.stepsLast" /></h2>
            <p><Message id="home.stepsDetail" /></p>
          </div>
          <ol className="landing-method-grid landing-reveal">
            <li>{focus && <StepIcon step="listen" />}<span>01</span><strong><Message id="home.listen" /></strong><p><Message id="home.listenHint" /></p></li>
            <li>{focus && <StepIcon step="check" />}<span>02</span><strong><Message id="home.check" /></strong><p><Message id="home.checkHint" /></p></li>
            <li>{focus && <StepIcon step="repeat" />}<span>03</span><strong><Message id="home.repeat" /></strong><p><Message id="home.repeatHint" /></p></li>
            <li>{focus && <StepIcon step="hear" />}<span>04</span><strong><Message id="home.identify" /></strong><p><Message id="home.identifyHint" /></p></li>
          </ol>
        </div>
      </section>

      <section aria-labelledby="landing-focus-title" className="landing-focus">
        <div className="landing-section-label landing-reveal"><span>03</span> <Message id="home.what" /></div>
        <div className="landing-focus-grid landing-reveal">
          <div className="landing-focus-copy">
            <h2 id="landing-focus-title"><Message id="home.hardest" /> <em><Message id="home.easiest" /></em></h2>
            <p><Message id="home.difficulty" /></p>
            <LibraryLink className="landing-text-link" href="/library"><Message id="home.explore" /> <ArrowUpRightIcon size={18} /></LibraryLink>
          </div>
          <div aria-labelledby="speech-patterns-heading" className="landing-patterns">
            <span className="sr-only" id="speech-patterns-heading"><Message id="home.patterns" /></span>
            <div><span><Message id="home.words" /></span><strong><Message id="home.join" /></strong><i aria-hidden="true">01</i></div>
            <div><span><Message id="home.sounds" /></span><strong><Message id="home.shorten" /></strong><i aria-hidden="true">02</i></div>
            <div><span><Message id="home.sounds" /></span><strong><Message id="home.change" /></strong><i aria-hidden="true">03</i></div>
            <div><span><Message id="home.sounds" /></span><strong><Message id="home.disappear" /></strong><i aria-hidden="true">04</i></div>
          </div>
        </div>

        <aside aria-labelledby="landing-words-title" className="landing-words-note landing-reveal">
          <div>
            <span className="landing-note-number"><Message id="home.bonus" /></span>
            <h2 id="landing-words-title"><Message id="home.learnWords" /></h2>
          </div>
          <p><Message id="home.saveWords" /></p>
        </aside>
      </section>

      <section aria-labelledby="landing-final-title" className="landing-final">
        <p><Message id="home.ready" /></p>
        <h2 id="landing-final-title"><Message id="home.start" /><br /><Message id="home.realEnglish" /></h2>
        <ButtonLink native={focus} href="/library" pill={!focus} size="lg" variant="primary">
          <Message id="home.browse" /> <ArrowUpRightIcon size={18} />
        </ButtonLink>
      </section>
    </>
  );
}

export default async function Home({ searchParams }: {
  searchParams: Promise<{ view?: string; landing?: string; preview?: string | string[] }>;
}) {
  const { view, landing, preview } = await searchParams;
  const video = homePreviewVideo(preview);
  return (
    <>
      {/* vinext renders the video URL and dimensions, but omits these two properties. */}
      {video && (
        <>
          <meta property="og:video:secure_url" content={video.url} />
          <meta property="og:video:type" content={video.type} />
        </>
      )}
      <Landing view={view} landing={landing} />
    </>
  );
}

function Landing({ view, landing }: { view?: string; landing?: string }) {
  const focus = isFocusView(view);
  if (process.env.NODE_ENV !== "production" && view === "focus" && landing !== "full") {
    return <HomeFocus />;
  }

  const HomeLink = focus ? "a" : Link;
  const footer = (
    <footer className="landing-footer">
      <div className="landing-footer-links">
        <HomeLink href="/">Unmumble</HomeLink>
        <HomeLink href="/extension"><Message id="extension.link" /></HomeLink>
        <HomeLink href="/ai"><Message id="connect.link" /></HomeLink>
        <HomeLink href="/privacy"><Message id="home.extensionPrivacy" /></HomeLink>
      </div>
      <span><Message id="home.trainer" /></span>
      <span><Message id="home.steps" /></span>
    </footer>
  );

  if (focus) {
    return (
      <>
        <HomeFocus>
          <div className="home-story">
            <LearningLoop />
            <ExtensionPromo />
            <AssistantPromo />
            <LandingDetails focus />
          </div>
        </HomeFocus>
        {footer}
      </>
    );
  }

  return (
    <>
      <SiteNavigation active="home" />
      <main className="landing-page">
        <section aria-labelledby="landing-title" className="landing-hero">
          <div aria-hidden="true" className="landing-orbit landing-orbit-one" />
          <div aria-hidden="true" className="landing-orbit landing-orbit-two" />

          <div className="landing-hero-copy">
            <p className="landing-kicker ui-rise" style={{ "--ui-index": 0 } as React.CSSProperties}><span aria-hidden="true" /><Message id="home.trainer" /></p>
            <h1 className="ui-rise" id="landing-title" style={{ "--ui-index": 1 } as React.CSSProperties}>
              <span><Message id="home.headline" /></span>
              <span className="landing-title-accent"><Message id="home.learnToHear" /></span>
            </h1>
            <p className="landing-intro ui-rise" style={{ "--ui-index": 2 } as React.CSSProperties}>
              <Message id="home.realSpeech" />
            </p>
            <div className="landing-actions ui-rise" style={{ "--ui-index": 3 } as React.CSSProperties}>
              <ButtonLink href="/library" pill size="lg" variant="primary">
                <Message id="home.browse" /> <ArrowUpRightIcon size={18} />
              </ButtonLink>
            </div>
          </div>
          <LearningLoop />
        </section>
        <LandingDetails />
      </main>
      {footer}
    </>
  );
}
