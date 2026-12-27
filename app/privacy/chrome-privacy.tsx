export function ChromePrivacy() {
  return (
    <section lang="en" aria-labelledby="chrome-extension">
      <h2 id="chrome-extension">Privacy Policy for Unmumble — Translate Subtitles as You Watch</h2>
      <p>
        The Unmumble Chrome extension translates selected web text and video subtitles.
        It uses your existing Unmumble account if you sign in. Its own settings are separate from the
        Android app and website.
      </p>
      <h3>Limited Use</h3>
      <p>
        The Extension complies with the Chrome Web Store User Data Policy, including
        its <a href="https://developer.chrome.com/docs/webstore/program-policies/limited-use">Limited Use requirements</a>.
        We use extension data only to verify your account, show interactive subtitles, translate text
        you choose and manage your vocabulary. We do not sell or rent this data or use it for advertising,
        credit checks or lending decisions.
      </p>
      <h3>What stays in Chrome</h3>
      <p>
        Chrome local storage holds your subtitle appearance, position, freeze and auto-pause preferences,
        translation language, disabled sites and optional DeepL key. The extension detects HTML5 video
        players and reads captions locally. SRT and VTT files stay on your device. You can turn the
        extension off for one site or everywhere. The extension does not collect browsing history,
        analytics, telemetry or advertising IDs.
      </p>
      <h3>What leaves your browser</h3>
      <ul>
        <li>
          <strong>Sign-in check.</strong> Even before you select text, the extension can send your
          existing Unmumble session cookie to Unmumble at <code>GET /api/me</code>. It receives your
          user ID, name and email and shows your email in the popup.
        </li>
        <li>
          <strong>Translation.</strong> Choosing “Translate with Unmumble” on a web page sends your
          selection and target language. Long selections travel in parts. The extension leaves the page
          URL and surrounding page text out of the translation. Selecting a subtitle word, phrase or
          full line can also send nearby lines for context. The same rules apply to selections from
          local subtitle files.
        </li>
        <li>
          <strong>DeepL.</strong> Normally the extension sends translation requests to Unmumble
          at <code>POST /api/translate</code> for forwarding to DeepL. If you enter a DeepL key in the
          extension itself, the requests go directly to <code>api-free.deepl.com</code> or
          {" "}<code>api.deepl.com</code>. Only DeepL receives that key in the authorization header.
        </li>
        <li>
          <strong>Checking for duplicates.</strong> Even with your own DeepL key, the extension
          sends a term that fits on a card and the proposed translation to Unmumble at
          {" "}<code>POST /api/phrases/lookup</code>. It checks again after edits. This returns a match
          status without creating a card. Earlier versions fetch your vocabulary from
          {" "}<code>GET /api/phrases</code> to check it locally.
        </li>
        <li>
          <strong>Save and Undo.</strong> Save sends the term, translation and any subtitle sentence
          to Unmumble at <code>POST /api/phrases</code>. Undo uses the new card’s ID to verify the
          account and card before requesting deletion through the same endpoint.
        </li>
      </ul>
      <p>
        Remove a local key in the extension popup, change site permissions at
        {" "}<code>chrome://extensions</code> or uninstall the extension to clear its local settings.
        You can delete saved cards in your <a href="https://unmumble.online/library">Unmumble library</a>.
      </p>
    </section>
  );
}
