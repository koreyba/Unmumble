import type { Metadata } from "next";

const title = "Privacy Policy for Unmumble Subtitle Companion";

export const metadata: Metadata = {
  title,
  description: "How the Unmumble Subtitle Companion Chrome extension handles subtitles, translations, and saved vocabulary.",
};

export default function PrivacyPage() {
  return (
    <main className="privacy-policy" lang="en">
      <header className="site-navigation" data-focus>
        {/* eslint-disable-next-line @next/next/no-html-link-for-pages -- The guest Worker serves / but rejects the /.rsc prefetch. */}
        <a aria-label="Unmumble" className="site-brand" href="/">
          <span aria-hidden="true" className="site-brand-logo" />
        </a>
      </header>

      <h1>{title}</h1>
      <p className="privacy-updated">Last updated: <time dateTime="2026-12-18">2026-12-18</time></p>

      <h2>Overview</h2>
      <p>
        Unmumble Subtitle Companion (&quot;the Extension&quot;) helps you learn languages from web videos by
        making subtitles interactive, translating selected words or phrases with DeepL, and saving
        vocabulary to your account on <a href="https://unmumble.online">https://unmumble.online</a>.
      </p>

      <h2>Limited Use</h2>
      <p>
        Unmumble Subtitle Companion complies with the Chrome Web Store User Data Policy, including
        its <a href="https://developer.chrome.com/docs/webstore/program-policies/limited-use">Limited Use requirements</a>.
        We use your data only to verify your account, display interactive subtitles, translate text
        you select, and manage your vocabulary. We share data only with the services described below
        for these purposes. We do not sell or rent your data or use it for advertising, credit checks,
        or lending decisions.
      </p>

      <h2>What Data Is Handled</h2>
      <ol>
        <li>
          <strong>Unmumble Account:</strong> The Extension automatically checks whether you are
          signed in (<code>GET /api/me</code>), even before you select text. It uses your existing
          session cookie for <code>unmumble.online</code> to verify your account, access your vocabulary,
          and use the built-in translator. Unmumble returns your account ID, name, and email address.
          The popup shows your email address.
        </li>
        <li>
          <strong>Extension Preferences (Stored Locally):</strong> Subtitle appearance settings
          (font size, backdrop opacity, text color, width, position, freeze lock, auto-pause preference,
          and target translation language) and the list of sites where you disable the Extension are
          stored locally in your browser using Chrome local storage.
        </li>
        <li>
          <strong>DeepL API Key (Stored Locally):</strong> If you enter your own DeepL API key in the
          Extension, it is stored locally in your browser (<code>chrome.storage.local</code>) and is
          sent only in the authorization header of translation requests to DeepL&apos;s official API
          (<code>api-free.deepl.com</code> or <code>api.deepl.com</code>). It is never sent to Unmumble
          or any other server.
        </li>
        <li>
          <strong>Selected Subtitle Text (User-Initiated Only):</strong> When you select a word or
          phrase or request a full-line translation, the Extension sends the selected text, nearby
          subtitle lines for context, and your target language for translation. By default, it sends
          this information to Unmumble (<code>POST /api/translate</code>), which forwards it to DeepL.
          If you enter your own DeepL API key in the Extension, it sends the translation request
          directly to DeepL instead.
        </li>
        <li>
          <strong>Vocabulary lookup and saving.</strong> When you select a word or phrase, the
          Extension sends it and the proposed translation to Unmumble to check your saved cards
          (<code>POST /api/phrases/lookup</code>). It repeats this check when you edit the translation.
          This also applies when you use your own DeepL key. The check does not save a card.
          When you click Save, the Extension sends the selected text, translation and subtitle
          sentence to your account (<code>POST /api/phrases</code>). Earlier versions check for
          saved words locally after retrieving your vocabulary (<code>GET /api/phrases</code>).
        </li>
      </ol>

      <h2>What Data Is NOT Collected</h2>
      <p>
        The Extension does not collect browsing history, analytics, telemetry, or advertising identifiers.
        It detects HTML5 video players and reads captions in your browser. If you open a local SRT or
        VTT file, the file stays on your device. The same translation and vocabulary rules apply to
        text you select from it. You can disable the Extension per site or globally at any time.
      </p>

      <h2>Third-Party Services</h2>
      <ul>
        <li>
          <strong><a href="https://www.deepl.com/en/privacy">DeepL SE</a></strong> receives the text
          you select for translation, subtitle context, and target language through Unmumble or directly
          from the Extension when you use your own DeepL API key.
        </li>
        <li>
          <strong><a href="https://unmumble.online">Unmumble</a></strong> verifies your account,
          provides the default translation service through DeepL, and stores vocabulary you choose to save.
        </li>
      </ul>

      <h2>Data Retention and Deletion</h2>
      <ul>
        <li>
          Local preferences and your DeepL API key remain in your browser until you uninstall the
          Extension. You can also remove the key at any time in the Extension popup.
        </li>
        <li>
          Saved phrases in your Unmumble account can be viewed or deleted anytime at{" "}
          <a href="https://unmumble.online/library">https://unmumble.online/library</a>.
        </li>
        <li>
          You can disable the Extension on a website from the popup or revoke website permissions
          at <code>chrome://extensions</code>.
        </li>
      </ul>

      <h2>Changes to This Policy</h2>
      <p>
        We may update this policy if the Extension&apos;s data practices change. The latest version
        will always be published at this URL with an updated revision date.
      </p>

      <h2>Contact</h2>
      <p>
        For privacy questions or support, contact:{" "}
        <a href="mailto:koreybadenis@gmail.com">koreybadenis@gmail.com</a>
      </p>
    </main>
  );
}
