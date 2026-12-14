import { ArrowUpRightIcon, ButtonLink, ChevronRightIcon, PlayIcon } from "./ui";
import { listenHref, startListeningHref } from "./focus-view";
import { Listener } from "./listener";
import { SiteNavigation } from "./site-navigation";

const samples = [
  { phrase: "did you", prompt: "Hear “d” and “y” blend into a “j” sound." },
  { phrase: "tell him", prompt: "Listen for the missing “h” in “him”." },
  { phrase: "I was gonna say", prompt: "Hear how “going to” becomes “gonna”." },
];

export function HomeFocus({ homeHref, children }: { homeHref?: string; children?: React.ReactNode }) {
  return (
    <>
      <SiteNavigation active="home" focus homeHref={homeHref} />
      <main className="home-focus">
        <section className="home-opening" aria-labelledby="home-headline">
          <div className="home-copy">
            <h1 id="home-headline">You know the words.<br />Learn to <span>hear them.</span></h1>
            <p>Listen to real English in short video clips. Slow down the tricky parts, check the captions and try again.</p>
            <div className="home-actions">
              <ButtonLink native href={startListeningHref} variant="primary" icon={<PlayIcon size={21} />}>
                Start listening
              </ButtonLink>
              <a href="/library?view=focus">Browse Library <ArrowUpRightIcon size={18} /></a>
            </div>
          </div>
          <Listener />
        </section>

        <section className="home-phrases" aria-labelledby="home-try">
          <div>
            <h2 id="home-try">Try a phrase</h2>
            <p>Pick one to hear it in a video.</p>
          </div>
          <div>
            {samples.map(({ phrase, prompt }) => (
              <ButtonLink native key={phrase} className="home-example" href={listenHref(phrase)} variant="ghost">
                <span><PlayIcon size={21} /></span>
                <span><strong>{phrase}</strong><small>{prompt}</small></span>
                <ChevronRightIcon size={18} />
              </ButtonLink>
            ))}
          </div>
        </section>
        {children}
      </main>
    </>
  );
}
