import { Message } from "@/app/components/interface-language";
import Link from "next/link";
import { HomeFocus } from "./components/home-focus";
import { isFocusView } from "./components/focus-view";
import { SpeechWave, StepIcon } from "./components/landing-art";
import type { Metadata } from "next";
import { socialPreviewMetadata } from "@/lib/social-preview";
import { SiteNavigation } from "@/app/components/site-navigation";
import { ArrowUpRightIcon, ButtonLink } from "@/app/components/ui";

export async function generateMetadata({
  searchParams,
}: {
  searchParams: Promise<{ preview?: string | string[] }>;
}): Promise<Metadata> {
  const { preview } = await searchParams;
  return socialPreviewMetadata(preview);
}

function LearningLoop() {
  return (
    <aside aria-label="The Unmumble learning loop" className="landing-sound-card">
      <div className="landing-card-topline">
        <span><Message>Sound</Message></span>
        <span className="landing-card-status"><i aria-hidden="true" /><Message>Clear</Message></span>
      </div>
      <div aria-hidden="true" className="landing-waveform">
        {[42, 68, 30, 82, 55, 94, 38, 72, 48, 88, 62, 100, 46, 78, 34, 66, 52, 86, 40, 70].map((height, index) => (
          <span key={`${height}-${index}`} style={{ height: `${height}%`, "--i": index } as React.CSSProperties} />
        ))}
      </div>
      <p className="landing-card-message"><Message>Turn one long sound into words you can hear.</Message></p>
      <div className="landing-card-steps">
        <span><Message>Listen</Message></span>
        <i aria-hidden="true" />
        <span><Message>Check</Message></span>
        <i aria-hidden="true" />
        <span><Message>Repeat</Message></span>
        <i aria-hidden="true" />
        <strong><Message>Hear</Message></strong>
      </div>
    </aside>
  );
}

function LandingDetails({ focus = false }: { focus?: boolean }) {
  const LibraryLink = focus ? "a" : Link;
  return (
    <>
      <section aria-labelledby="landing-problem-title" className="landing-problem">
        <div className="landing-section-label landing-reveal"><span>01</span> <Message>Why it works</Message></div>
        <div className="landing-problem-grid landing-reveal">
          <h2 id="landing-problem-title"><Message>Listening more is</Message> <em><Message>not always</Message></em> <Message>enough.</Message></h2>
          <div>
            <p>
              <Message>Sometimes, English sounds like one long sound. You listen again, but still cannot hear the words. Progress begins when you connect the sounds with the actual words—and repeat until the phrase becomes recognizable without captions.</Message>
            </p>
            <div aria-hidden="true" className="landing-clarity-scale">
              <div><span><Message>Before</Message></span><strong><Message>One long sound.</Message></strong>{focus && <SpeechWave />}</div>
              <i />
              <div><span><Message>After</Message></span><strong><Message>Words you can hear.</Message></strong>{focus && <SpeechWave separated />}</div>
            </div>
          </div>
        </div>
      </section>

      <section aria-labelledby="landing-method-title" className="landing-method">
        <div className="landing-method-inner">
          <div className="landing-section-label landing-section-label-dark landing-reveal"><span>02</span> <Message>How to train</Message></div>
          <div className="landing-method-heading landing-reveal">
            <h2 id="landing-method-title"><Message>Listen. Check.</Message><br /><Message>Repeat. Hear.</Message></h2>
            <p><Message>Listen to the phrase. Read the captions. Slow it down if you need to. Repeat until you can hear the words without reading them.</Message></p>
          </div>
          <ol className="landing-method-grid landing-reveal">
            <li>{focus && <StepIcon step="listen" />}<span>01</span><strong><Message>Listen</Message></strong><p><Message>Hear the phrase in real speech.</Message></p></li>
            <li>{focus && <StepIcon step="check" />}<span>02</span><strong><Message>Check</Message></strong><p><Message>Read the words in the captions.</Message></p></li>
            <li>{focus && <StepIcon step="repeat" />}<span>03</span><strong><Message>Repeat</Message></strong><p><Message>Play it again. Slow it down.</Message></p></li>
            <li>{focus && <StepIcon step="hear" />}<span>04</span><strong><Message>Hear</Message></strong><p><Message>Listen without reading the words.</Message></p></li>
          </ol>
        </div>
      </section>

      <section aria-labelledby="landing-focus-title" className="landing-focus">
        <div className="landing-section-label landing-reveal"><span>03</span> <Message>What to practice</Message></div>
        <div className="landing-focus-grid landing-reveal">
          <div className="landing-focus-copy">
            <h2 id="landing-focus-title"><Message>The hardest English is often made of the</Message> <em><Message>easiest words.</Message></em></h2>
            <p><Message>Long words are often easier to hear. Short, common words can join together. Their sounds can change or disappear. Unmumble groups these changes, so you can practice the phrases that are hard to hear.</Message></p>
            <LibraryLink className="landing-text-link" href="/library"><Message>Explore Hard-to-Hear Phrases</Message> <ArrowUpRightIcon size={18} /></LibraryLink>
          </div>
          <div aria-label="Common changes in real speech" className="landing-patterns">
            <div><span><Message>Words</Message></span><strong><Message>join together</Message></strong><i aria-hidden="true">01</i></div>
            <div><span><Message>Sounds</Message></span><strong><Message>become shorter</Message></strong><i aria-hidden="true">02</i></div>
            <div><span><Message>Sounds</Message></span><strong><Message>change</Message></strong><i aria-hidden="true">03</i></div>
            <div><span><Message>Sounds</Message></span><strong><Message>disappear</Message></strong><i aria-hidden="true">04</i></div>
          </div>
        </div>

        <aside aria-labelledby="landing-words-title" className="landing-words-note landing-reveal">
          <div>
            <span className="landing-note-number"><Message>Bonus</Message></span>
            <h2 id="landing-words-title"><Message>Learn new words along the way.</Message></h2>
          </div>
          <p><Message>Save new words and phrases while you practice. Learning new words is a bonus. The main goal is to hear spoken English clearly.</Message></p>
        </aside>
      </section>

      <section aria-labelledby="landing-final-title" className="landing-final">
        <p><Message>Ready when you are.</Message></p>
        <h2 id="landing-final-title"><Message>Start hearing</Message><br /><Message>real English.</Message></h2>
        <ButtonLink native={focus} href="/library" pill={!focus} size="lg" variant="primary">
          <Message>Browse Library</Message> <ArrowUpRightIcon size={18} />
        </ButtonLink>
      </section>
    </>
  );
}

export default async function Home({ searchParams }: {
  searchParams: Promise<{ view?: string; landing?: string }>;
}) {
  const { view, landing } = await searchParams;
  const focus = isFocusView(view);
  if (process.env.NODE_ENV !== "production" && view === "focus" && landing !== "full") {
    return <HomeFocus />;
  }

  const HomeLink = focus ? "a" : Link;
  const footer = (
    <footer className="landing-footer">
      <HomeLink href="/">Unmumble</HomeLink>
      <span><Message>Connected speech trainer</Message></span>
      <span><Message>Listen. Check. Repeat. Hear.</Message></span>
    </footer>
  );

  if (focus) {
    return (
      <>
        <HomeFocus>
          <div className="home-story">
            <LearningLoop />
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
            <p className="landing-kicker ui-rise" style={{ "--ui-index": 0 } as React.CSSProperties}><span aria-hidden="true" /><Message>Connected speech trainer</Message></p>
            <h1 className="ui-rise" id="landing-title" style={{ "--ui-index": 1 } as React.CSSProperties}>
              <span><Message>You know the words.</Message></span>
              <span className="landing-title-accent"><Message>Learn to hear them.</Message></span>
            </h1>
            <p className="landing-intro ui-rise" style={{ "--ui-index": 2 } as React.CSSProperties}>
              <Message>In real speech, words can sound different. They join together, become shorter, or lose sounds. Unmumble helps you find a phrase, listen to it, slow it down, and read the captions. Repeat until you can hear the words clearly on your own.</Message>
            </p>
            <div className="landing-actions ui-rise" style={{ "--ui-index": 3 } as React.CSSProperties}>
              <ButtonLink href="/library" pill size="lg" variant="primary">
                <Message>Browse Library</Message> <ArrowUpRightIcon size={18} />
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
