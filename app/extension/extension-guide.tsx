"use client";

import { useState, useSyncExternalStore } from "react";
import { useTranslate } from "@/app/components/interface-language";
import {
  ArrowUpRightIcon,
  ButtonLink,
  CheckIcon,
  ChromeIcon,
  PlayIcon,
  SpeakerIcon,
} from "@/app/components/ui";

const chromeWebStoreUrl =
  "https://chromewebstore.google.com/detail/bmchgagajcocljcdiebhffambdbcalnj";
const demoVideoEmbedUrl =
  "https://www.youtube-nocookie.com/embed/l-W9A1NGTJo?autoplay=1&rel=0";

type DemoToken = {
  word: string;
  key: string;
  meaningId: string;
  noteId: string;
};

type DemoCue = {
  id: string;
  time: string;
  lineId: string;
  defaultWord: string;
  tokens: DemoToken[];
};

const demoCues: DemoCue[] = [
  {
    id: "gonna",
    time: "01:14",
    lineId: "extension.cue1Full",
    defaultWord: "gonna",
    tokens: [
      { word: "We're", key: "were", meaningId: "extension.wordWere", noteId: "extension.noteWere" },
      { word: "gonna", key: "gonna", meaningId: "extension.wordGonna", noteId: "extension.noteGonna" },
      { word: "grab", key: "grab", meaningId: "extension.wordGrab", noteId: "extension.noteGrab" },
      { word: "a quick bite", key: "bite", meaningId: "extension.wordBite", noteId: "extension.noteBite" },
      { word: "soon.", key: "soon", meaningId: "extension.wordSoon", noteId: "extension.noteSoon" },
    ],
  },
  {
    id: "catch",
    time: "01:18",
    lineId: "extension.cue2Full",
    defaultWord: "catch",
    tokens: [
      { word: "Did you", key: "didyou", meaningId: "extension.wordDidYou", noteId: "extension.noteDidYou" },
      { word: "catch", key: "catch", meaningId: "extension.wordCatch", noteId: "extension.noteCatch" },
      { word: "what", key: "what", meaningId: "extension.wordWhat", noteId: "extension.noteWhat" },
      { word: "he just said?", key: "said", meaningId: "extension.wordSaid", noteId: "extension.noteSaid" },
    ],
  },
  {
    id: "tellhim",
    time: "01:22",
    lineId: "extension.cue3Full",
    defaultWord: "him",
    tokens: [
      { word: "Tell", key: "tell", meaningId: "extension.wordTell", noteId: "extension.noteTell" },
      { word: "him", key: "him", meaningId: "extension.wordHim", noteId: "extension.noteHim" },
      { word: "I'll call back", key: "callback", meaningId: "extension.wordCallBack", noteId: "extension.noteCallBack" },
      { word: "in a second.", key: "second", meaningId: "extension.wordSecond", noteId: "extension.noteSecond" },
    ],
  },
];

const featureKeys = [
  "extension.featureSites",
  "extension.featureToggle",
  "extension.featureLookup",
  "extension.featureDeepl",
  "extension.featureStyle",
  "extension.featureSpeech",
  "extension.featureFullLine",
  "extension.featureFiles",
];

const subscribe = () => () => {};

function SubtitleDemo() {
  const t = useTranslate();
  const ready = useSyncExternalStore(subscribe, () => true, () => false);
  const [cueIndex, setCueIndex] = useState(0);
  const [selectedKey, setSelectedKey] = useState("gonna");
  const [savedKeys, setSavedKeys] = useState<string[]>(["catch"]);
  const [subsVisible, setSubsVisible] = useState(true);
  const [showVideo, setShowVideo] = useState(false);
  const [pulse, setPulse] = useState(false);

  const cue = demoCues[cueIndex];
  const activeToken =
    cue.tokens.find((token) => token.key === selectedKey) ?? cue.tokens[0];
  const isSaved = savedKeys.includes(activeToken.key);

  function goToCue(nextIndex: number) {
    const wrapped = (nextIndex + demoCues.length) % demoCues.length;
    setCueIndex(wrapped);
    const nextCue = demoCues[wrapped];
    const nextToken =
      nextCue.tokens.find((token) => token.key === nextCue.defaultWord)
      ?? nextCue.tokens[0];
    setSelectedKey(nextToken.key);
  }

  function replayCue() {
    setShowVideo(false);
    setPulse(false);
    requestAnimationFrame(() => setPulse(true));
  }

  function toggleSaved(key: string) {
    setSavedKeys((current) =>
      current.includes(key)
        ? current.filter((item) => item !== key)
        : [...current, key],
    );
  }

  if (showVideo) {
    return (
      <div className="ext-demo ext-demo--video">
        <div className="ext-video-frame">
          <iframe
            allow="autoplay; encrypted-media; picture-in-picture"
            allowFullScreen
            src={demoVideoEmbedUrl}
            title={t("extension.demoVideoTitle")}
          />
        </div>
        <button
          className="ext-demo-switch"
          onClick={() => setShowVideo(false)}
          type="button"
        >
          {t("extension.demoBack")}
        </button>
      </div>
    );
  }

  return (
    <div className="ext-demo" data-pulse={pulse || undefined}>
      <div className="ext-demo-top">
        <span className="ext-demo-status">
          <i aria-hidden="true" />
          {t("extension.demoPaused")} · {cue.time}
        </span>
        <button
          className="ext-demo-video-btn"
          disabled={!ready}
          onClick={() => setShowVideo(true)}
          type="button"
        >
          <PlayIcon size={14} />
          <span>{t("extension.demoWatch")}</span>
        </button>
      </div>

      <div className="ext-popover" role="region" aria-label={t("extension.demoPopover")}>
        <div className="ext-popover-main">
          <div>
            <div className="ext-popover-word">
              <strong lang="en">{activeToken.word.replace(/[.,!?]/g, "")}</strong>
              <span aria-hidden="true" className="ext-popover-speaker">
                <SpeakerIcon size={15} />
              </span>
            </div>
            <p className="ext-popover-meaning">{t(activeToken.meaningId)}</p>
            <p className="ext-popover-note">{t(activeToken.noteId)}</p>
          </div>
          <button
            className={isSaved ? "ext-save-btn ext-save-btn--saved" : "ext-save-btn"}
            disabled={!ready}
            onClick={() => toggleSaved(activeToken.key)}
            type="button"
          >
            {isSaved ? (
              <>
                <CheckIcon size={14} />
                <span>{t("extension.demoSaved")}</span>
              </>
            ) : (
              <span>{t("extension.demoSave")}</span>
            )}
          </button>
        </div>
        <p className="ext-popover-full">{t(cue.lineId)}</p>
      </div>

      <div className="ext-caption-row">
        <button
          aria-label={t("extension.demoPrev")}
          className="ext-cue-btn"
          disabled={!ready}
          onClick={() => goToCue(cueIndex - 1)}
          type="button"
        >
          ‹
        </button>
        {subsVisible ? (
          <div className="ext-caption-box">
            {cue.tokens.map((token) => (
              <button
                className="ext-token"
                data-selected={token.key === activeToken.key || undefined}
                disabled={!ready}
                key={token.key}
                lang="en"
                onClick={() => setSelectedKey(token.key)}
                type="button"
              >
                {token.word}
              </button>
            ))}
          </div>
        ) : (
          <div className="ext-caption-hidden">{t("extension.demoHidden")}</div>
        )}
        <button
          aria-label={t("extension.demoNext")}
          className="ext-cue-btn"
          disabled={!ready}
          onClick={() => goToCue(cueIndex + 1)}
          type="button"
        >
          ›
        </button>
      </div>

      <div className="ext-demo-foot">
        <span>{t("extension.demoHint")}</span>
        <div className="ext-demo-keys">
          <button disabled={!ready} onClick={replayCue} type="button">
            <kbd lang="en">R</kbd> {t("extension.keyRepeat")}
          </button>
          <button disabled={!ready} onClick={() => setSubsVisible((value) => !value)} type="button">
            <kbd lang="en">S</kbd> {t(subsVisible ? "extension.keyHide" : "extension.keyShow")}
          </button>
        </div>
      </div>
    </div>
  );
}

export function ExtensionGuide() {
  const t = useTranslate();
  return (
    <main className="extension-guide">
      <header className="ext-intro">
        <div>
          <p className="ext-kicker">
            <ChromeIcon size={17} />
            <span>{t("extension.kicker")}</span>
          </p>
          <h1>
            {t("extension.title")} <span>{t("extension.highlight")}</span>
          </h1>
          <p className="ext-lead">{t("extension.intro")}</p>
          <div className="ext-actions">
            <ButtonLink
              href={chromeWebStoreUrl}
              native
              rel="noreferrer"
              target="_blank"
              variant="primary"
            >
              <ChromeIcon size={19} />
              <span>{t("extension.install")}</span>
              <ArrowUpRightIcon size={18} />
            </ButtonLink>
            <p className="ext-meta">{t("extension.requirements")}</p>
          </div>
        </div>
        <SubtitleDemo />
      </header>

      <section className="ext-section" aria-labelledby="ext-how-heading">
        <h2 id="ext-how-heading">{t("extension.howHeading")}</h2>
        <div>
          <ol className="ext-steps">
            <li>
              <span>01</span>
              <div>
                <strong>{t("extension.step1Title")}</strong>
                <p>{t("extension.step1Body")}</p>
              </div>
            </li>
            <li>
              <span>02</span>
              <div>
                <strong>{t("extension.step2Title")}</strong>
                <p>{t("extension.step2Body")}</p>
              </div>
            </li>
            <li>
              <span>03</span>
              <div>
                <strong>{t("extension.step3Title")}</strong>
                <p>{t("extension.step3Body")}</p>
              </div>
            </li>
          </ol>
          <details className="ext-details">
            <summary>{t("extension.allFeatures")}</summary>
            <ul className="ext-features">
              {featureKeys.map((key) => (
                <li key={key}>
                  <CheckIcon size={16} />
                  <span>{t(key)}</span>
                </li>
              ))}
            </ul>
          </details>
        </div>
      </section>

      <section className="ext-section" aria-labelledby="ext-keys-heading">
        <h2 id="ext-keys-heading">{t("extension.controlsHeading")}</h2>
        <div className="ext-shortcuts">
          <div>
            <span className="ext-kbd-pair">
              <kbd>←</kbd>
              <kbd>→</kbd>
            </span>
            <span>{t("extension.shortcutMove")}</span>
          </div>
          <div>
            <kbd lang="en">R</kbd>
            <span>{t("extension.keyRepeat")}</span>
          </div>
          <div>
            <kbd lang="en">S</kbd>
            <span>{t("extension.shortcutSubs")}</span>
          </div>
        </div>
      </section>

      <section className="ext-section" aria-labelledby="ext-start-heading">
        <div>
          <h2 id="ext-start-heading">{t("extension.startHeading")}</h2>
          <p className="ext-section-note">{t("extension.startNote")}</p>
        </div>
        <div>
          <ol className="ext-setup-list">
            <li>{t("extension.setup1")}</li>
            <li>{t("extension.setup2")}</li>
            <li>{t("extension.setup3")}</li>
          </ol>
          <details className="ext-details">
            <summary>{t("extension.privacyHeading")}</summary>
            <div className="ext-privacy">
              <p>{t("extension.privacy1")}</p>
              <p>{t("extension.privacy2")}</p>
              <a href="/privacy">{t("home.extensionPrivacy")}</a>
            </div>
          </details>
        </div>
      </section>
    </main>
  );
}
